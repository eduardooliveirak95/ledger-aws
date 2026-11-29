"""
Testes do terraform/plan-summary.py, com planos JSON inventados (como os do "terraform show -json"). O script decide se
um plan pode ser aplicado: tem de sair com erro quando apaga ou substitui algum recurso e, com --imports-only ou
--no-changes, também quando muda ou cria algum. E nunca pode mostrar valores (os logs do GitHub Actions são públicos), só endereços e nomes de atributos.

    pytest -q tests/test_plan_summary.py
"""
import json
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "terraform" / "plan-summary.py"
# Valores que nunca podem aparecer no resumo (inventados): o email, um id, um número de conta e os valores novos de uma
# mudança e de um recurso a criar
SECRETS = ["alertas@example.com", "abc123secret", "999988887777", "novo-remetente@example.com", "bucket-segredo-77"]


def run(plan, *args):
    """Corre o script como no Actions (o plan pelo stdin) e devolve (código de saída, texto)."""
    p = subprocess.run([sys.executable, "-I", str(SCRIPT), *args], input=json.dumps(plan),
                       capture_output=True, text=True, timeout=30)
    assert p.stderr == ""
    for s in SECRETS:
        assert s not in p.stdout
    return p.returncode, p.stdout


def rc(address, actions, before=None, after=None, unknown=None, importing=False, replace_paths=None):
    change = {"actions": actions, "before": before, "after": after, "after_unknown": unknown or {}}
    if importing:
        change["importing"] = {"id": "abc123secret"}
    if replace_paths is not None:
        change["replace_paths"] = replace_paths
    return {"address": address, "change": change}


TABLE = {"name": "ledger-EntriesTable-X", "read_capacity": 25}
EMAIL = {"email_identity": "alertas@example.com"}


def test_only_imports_passes_in_both_modes():
    plan = {"resource_changes": [
        rc("module.data.aws_dynamodb_table.entries", ["no-op"], TABLE, TABLE, importing=True),
        rc("module.auth.aws_cognito_user_pool.users", ["no-op"], {"name": "u"}, {"name": "u"}, importing=True),
        rc("data.aws_region.current", ["read"], None, {"region": "eu-west-1"}),
    ]}
    for args in ((), ("--imports-only",)):
        code, out = run(plan, *args)
        assert code == 0
        assert "Plan: 2 a importar · 0 a criar · 0 a mudar · 0 a apagar · 0 a substituir" in out
    assert "OK: só importações." in out


def test_sensitive_only_updates_pass_with_imports_only():
    # O Terraform mostra como "update" um valor que só passa a sensitive (fica igual); [false] e {} no after_unknown
    # não querem dizer "só se sabe no apply".
    same = {"email_identity": "alertas@example.com", "tags": {}, "dkim": [{"x": 1}]}
    plan = {"resource_changes": [
        rc("module.backup.aws_sesv2_email_identity.sender", ["update"], same, dict(same),
           unknown={"tags": {}, "dkim": [{"x": False}]}, importing=True),
    ]}
    code, out = run(plan, "--imports-only")
    assert code == 0
    assert "· 0 a mudar ·" in out
    assert "Só passam a sensitive (o valor fica igual): 1" in out
    assert "  = module.backup.aws_sesv2_email_identity.sender" in out


def test_real_change_fails_only_with_imports_only():
    plan = {"resource_changes": [
        rc("module.data.aws_dynamodb_table.entries", ["update"], TABLE, dict(TABLE, read_capacity=1), importing=True),
        # Um valor sensível que muda: no resumo só pode aparecer o nome do atributo, nem o valor antigo nem o novo
        rc("module.backup.aws_sesv2_email_identity.sender", ["update"], EMAIL,
           {"email_identity": "novo-remetente@example.com"}),
        # Um atributo que só se sabe no apply também é uma mudança
        rc("module.site.aws_s3_bucket.site", ["update"], {"bucket": "b"}, {"bucket": "b"},
           unknown={"website": [{"endpoint": True}]}),
    ]}
    code, out = run(plan)
    assert code == 0
    assert "Plan: 1 a importar · 0 a criar · 3 a mudar · 0 a apagar · 0 a substituir" in out
    # A linha inteira: com o valor à frente (ex.: "read_capacity: 25 → 1") deixava de bater
    lines = out.splitlines()
    assert "  ~ module.data.aws_dynamodb_table.entries: read_capacity" in lines
    assert "  ~ module.backup.aws_sesv2_email_identity.sender: email_identity" in lines
    assert "  ~ module.site.aws_s3_bucket.site: website" in lines
    code, out = run(plan, "--imports-only")
    assert code == 1
    assert "ERRO: o plan não é só de importações" in out


def test_create_fails_only_with_imports_only():
    plan = {"resource_changes": [rc("aws_s3_bucket.new", ["create"], None, {"bucket": "bucket-segredo-77"})]}
    assert run(plan)[0] == 0
    code, out = run(plan, "--imports-only")
    assert code == 1
    assert "  + aws_s3_bucket.new" in out.splitlines()


def test_delete_fails_in_both_modes():
    plan = {"resource_changes": [
        rc("module.auth.aws_cognito_user_pool.users", ["delete"], {"name": "u", "account": "999988887777"}, None),
    ]}
    for args in ((), ("--imports-only",)):
        code, out = run(plan, *args)
        assert code == 1
        assert "· 1 a apagar ·" in out
        assert "  - module.auth.aws_cognito_user_pool.users" in out
        assert "ERRO: o plan apaga ou substitui recursos. Não aplicar." in out


def test_replace_fails_in_both_modes_and_shows_the_attribute():
    # As duas ordens: "create_before_destroy" dá ["create", "delete"]; o normal, ["delete", "create"]
    for actions in (["delete", "create"], ["create", "delete"]):
        plan = {"resource_changes": [
            rc("module.auth.aws_cognito_user_pool.users", actions, {"name": "u"}, {"name": "abc123secret"},
               replace_paths=[["username_configuration"], ["name"]]),
        ]}
        for args in ((), ("--imports-only",)):
            code, out = run(plan, *args)
            assert code == 1
            assert "· 1 a substituir" in out
            assert "  -/+ module.auth.aws_cognito_user_pool.users: name, username_configuration" in out


def test_plan_from_a_file(tmp_path):
    f = tmp_path / "plan.json"
    f.write_text(json.dumps({"resource_changes": [rc("aws_s3_bucket.old", ["delete"], {"bucket": "b"}, None)]}))
    p = subprocess.run([sys.executable, "-I", str(SCRIPT), str(f)], capture_output=True, text=True, timeout=30)
    assert p.returncode == 1
    assert "· 1 a apagar ·" in p.stdout


def test_no_changes_mode():
    # Quando nada mudou no terraform/ nem no backend/ desde o último deploy, o workflow usa --no-changes: passa sem mudanças
    # (e com as que só passam a sensitive), falha com qualquer recurso a criar, mudar, apagar ou substituir
    same = {"email_identity": "alertas@example.com", "tags": {}}
    ok_plans = [
        {"resource_changes": [rc("module.data.aws_dynamodb_table.entries", ["no-op"], TABLE, TABLE),
                              rc("data.archive_file.backend", ["read"], None, {"output_path": "x"})]},
        {"resource_changes": [rc("module.backup.aws_sesv2_email_identity.sender", ["update"], same, dict(same))]},
        {},
    ]
    for plan in ok_plans:
        code, out = run(plan, "--no-changes")
        assert code == 0
        assert "OK: sem mudanças." in out.splitlines()
    bad_plans = [
        {"resource_changes": [rc("module.data.aws_dynamodb_table.entries", ["update"], TABLE, dict(TABLE, read_capacity=1))]},
        {"resource_changes": [rc("aws_s3_bucket.new", ["create"], None, {"bucket": "bucket-segredo-77"})]},
    ]
    for plan in bad_plans:
        code, out = run(plan, "--no-changes")
        assert code == 1
        assert out.splitlines()[-1].startswith("ERRO: desde o último deploy com sucesso, nada mudou no terraform/")
        # Sem --no-changes, a mesma mudança passa (só o apagar e o substituir travam)
        assert run(plan)[0] == 0
    code, out = run({"resource_changes": [rc("aws_s3_bucket.old", ["delete"], {"bucket": "b"}, None)]}, "--no-changes")
    assert code == 1
    assert "ERRO: o plan apaga ou substitui recursos. Não aplicar." in out
