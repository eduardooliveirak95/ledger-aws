"""
Testes do template.yaml (a infraestrutura enquanto o deploy é o SAM). Lê o template com o cfn-lint (já instalado pelo
requirements-dev.txt), que entende as tags do CloudFormation (!Ref, !Sub, !GetAtt...).

    pytest -q tests/test_template.py
"""
from pathlib import Path

from cfnlint.decode import decode

TEMPLATE = Path(__file__).resolve().parents[1] / "template.yaml"


def test_every_resource_is_retained():
    # A passagem para o Terraform importa os recursos que existem e depois apaga a stack: um recurso sem as duas
    # políticas "Retain" era apagado com ela (ou, numa substituição, o antigo). Vale também para os que entrarem de novo
    # no template até lá. O SAM passa-as aos recursos que gera (roles, permissões, stage, schedule...).
    template, errors = decode(str(TEMPLATE))
    assert not errors, errors
    resources = template["Resources"]
    assert resources
    missing = sorted(name for name, r in resources.items()
                     if r.get("DeletionPolicy") != "Retain" or r.get("UpdateReplacePolicy") != "Retain")
    assert missing == [], f"Sem DeletionPolicy/UpdateReplacePolicy Retain: {', '.join(missing)}"
