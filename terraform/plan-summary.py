#!/usr/bin/env python3
"""Resumo de um plan do Terraform, sem valores: quantos recursos se importam, criam, mudam, apagam e substituem e, em cada
mudança, só os nomes dos atributos (os valores podem ter ids e emails, e os logs do GitHub Actions são públicos).

  terraform plan -out=tfplan > /dev/null     (a saída do plan mostra ids e emails nas linhas "[id=…]")
  terraform show -json tfplan | python3 ../../plan-summary.py [--imports-only | --no-changes]

Sai com erro (1) se o plan apaga ou substitui algum recurso. Com --imports-only, também se fizer alguma mudança real: só
deixa passar as importações e as "mudanças" que só marcam um valor como sensitive (o Terraform mostra-as como update, com
"The value is unchanged"). Com --no-changes, o mesmo: o workflow usa-o quando nada mudou no terraform/ nem no backend/
desde o último deploy com sucesso; aí, uma mudança não vem dos commits (foi feita à mão na consola, no secret
TF_PROD_TFVARS, ou é do provider) e não se aplica sem alguém a ver.
Só usa a biblioteca padrão do Python.
"""
import json
import sys


def has_unknown(value):
    """No after_unknown, um atributo só se sabe no apply se tiver um true em algum lado ([false] ou {} não contam)."""
    if isinstance(value, dict):
        return any(has_unknown(v) for v in value.values())
    if isinstance(value, list):
        return any(has_unknown(v) for v in value)
    return value is True


def changed_attributes(before, after, unknown):
    """Os atributos (do 1.º nível) com um valor diferente depois do plan, ou que só se sabem no apply."""
    before, after, unknown = before or {}, after or {}, unknown or {}
    names = set()
    for key in set(before) | set(after) | set(unknown):
        if before.get(key) != after.get(key) or has_unknown(unknown.get(key)):
            names.add(key)
    return sorted(names)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    imports_only = "--imports-only" in sys.argv[1:]
    no_changes = "--no-changes" in sys.argv[1:]
    plan = json.load(open(args[0]) if args else sys.stdin)

    imported, sensitive_only, created, updated, deleted, replaced = [], [], [], [], [], []
    for rc in plan.get("resource_changes", []):
        change, address = rc["change"], rc["address"]
        actions = change["actions"]
        if change.get("importing"):
            imported.append(address)
        if actions in (["no-op"], ["read"]):
            continue
        if actions == ["create"]:
            created.append((address, []))
        elif actions == ["delete"]:
            deleted.append((address, []))
        elif sorted(actions) == ["create", "delete"]:
            paths = change.get("replace_paths") or []
            replaced.append((address, sorted({str(p[0]) for p in paths if p})))
        elif actions == ["update"]:
            attrs = changed_attributes(change.get("before"), change.get("after"), change.get("after_unknown"))
            (updated if attrs else sensitive_only).append((address, attrs))
        else:
            updated.append((address, ["(" + "/".join(actions) + ")"]))

    print(f"Plan: {len(imported)} a importar · {len(created)} a criar · {len(updated)} a mudar · "
          f"{len(deleted)} a apagar · {len(replaced)} a substituir")
    if sensitive_only:
        print(f"Só passam a sensitive (o valor fica igual): {len(sensitive_only)}")
        for address, _ in sensitive_only:
            print(f"  = {address}")
    for title, sign, items in (("A criar", "+", created), ("A mudar", "~", updated),
                               ("A apagar", "-", deleted), ("A substituir (apaga e cria de novo)", "-/+", replaced)):
        if items:
            print(f"{title}:")
            for address, attrs in items:
                print(f"  {sign} {address}" + (f": {', '.join(attrs)}" if attrs else ""))

    if deleted or replaced:
        print("ERRO: o plan apaga ou substitui recursos. Não aplicar.")
        return 1
    if imports_only and (created or updated):
        print("ERRO: o plan não é só de importações (há recursos a criar ou a mudar).")
        return 1
    if no_changes and (created or updated):
        print("ERRO: desde o último deploy com sucesso, nada mudou no terraform/ nem no backend/, mas o plan cria ou muda"
              " recursos (uma mudança feita à mão na consola, no secret TF_PROD_TFVARS, ou do provider). Ver o plan no"
              " CloudShell; para o aplicar mesmo assim, \"Run workflow\" no Actions.")
        return 1
    if imports_only:
        print("OK: só importações.")
    elif no_changes:
        print("OK: sem mudanças.")
    else:
        print("OK: nada é apagado nem substituído.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
