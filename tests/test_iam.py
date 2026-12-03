"""
As permissões IAM de cada função Lambda (as políticas inline no terraform/modules) contra as chamadas que o código faz à AWS.

Cada função corre aqui, contra a AWS falsa do moto, todos os caminhos que chamam a AWS, e cada ação fica registada (ex.:
dynamodb:Query). Cada ação usada tem de estar permitida na política da função (senão, na produção, dava AccessDenied) e cada
ação permitida tem de ser usada (as permissões mínimas). Ao pôr no backend uma chamada nova à AWS: a ação vai para a política
da função no terraform/ e, se for um caminho novo, para o cenário aqui.

    pytest -q tests/test_iam.py
"""
import json
import os
import re
import sys
from contextlib import contextmanager
from pathlib import Path

import pytest

os.environ.update(AWS_DEFAULT_REGION="eu-west-1", AWS_ACCESS_KEY_ID="test",
                  AWS_SECRET_ACCESS_KEY="test", TABLE_NAME="ledger-test", SENDER_EMAIL="ledger@example.com")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

import boto3  # noqa: E402
from moto import mock_aws  # noqa: E402

import app  # noqa: E402

# Função (o nome no app.py) → o módulo do terraform/ e as políticas inline dela (com os nomes que o SAM lhes deu).
POLICIES = {
    "handler": ("api", ["ApiFunctionRolePolicy0", "ApiFunctionRolePolicy1"]),
    "admin": ("api", ["AdminFunctionRolePolicy0"]),
    "daily_backup": ("backup", ["DailyBackupFunctionRolePolicy0", "DailyBackupFunctionRolePolicy1"]),
    "post_login": ("auth", ["PostLoginFunctionRolePolicy0"]),
    "custom_message": ("auth", []),
}
# Permitidas sem serem usadas aqui, de propósito.
UNUSED_ON_PURPOSE = {
    # O backup vai pelo SendEmail do SES v2 (o email inteiro, com os anexos); o SendRawEmail fica para o SES não recusar o
    # envio se também pedir essa ação para um email "raw" (a documentação só fala no SendEmail, mas isso não se testa aqui).
    "daily_backup": {"ses:SendRawEmail"},
}

TOKENS = re.compile(r'"(?:[^"\\\n]|\\.)*"|#[^\n]*')


def policy_statements(module, name):
    """As declarações da política inline `name` do terraform/modules/<module>/main.tf: [(Effect, [ações])].

    Lê o HCL do jsonencode à mão: os textos entre aspas passam a "0", "1"... (dentro deles pode haver chavetas, como em
    "${var.table_arn}") e os comentários saem; assim, as chavetas que sobram são só as dos objetos.
    """
    strings = []

    def keep(m):
        if m.group(0).startswith("#"):
            return ""
        strings.append(m.group(0)[1:-1])
        return f'"{len(strings) - 1}"'

    code = TOKENS.sub(keep, (ROOT / "terraform/modules" / module / "main.tf").read_text())
    start = code.index(f"{name} = jsonencode(")
    body = code[code.index("Statement", start):]
    body = body[body.index("[") + 1:]
    statements, depth, begin = [], 0, 0
    for i, c in enumerate(body):
        if c in "{[":
            begin = i if depth == 0 else begin
            depth += 1
        elif c in "}]":
            depth -= 1
            if depth < 0:
                break
            if depth == 0 and c == "}":
                statements.append(body[begin:i + 1])
    out = []
    for st in statements:
        effect = strings[int(re.search(r'Effect\s*=\s*"(\d+)"', st).group(1))]
        action = re.search(r'\bAction\s*=\s*(\[[^\]]*\]|"\d+")', st).group(1)
        out.append((effect, [strings[int(n)] for n in re.findall(r'"(\d+)"', action)]))
    return out


def allowed_actions(function):
    module, names = POLICIES[function]
    return {a for n in names for effect, actions in policy_statements(module, n) if effect == "Allow" for a in actions}


CURRENT, USED = [None], {}


def record(model, **kwargs):
    """Gancho do botocore antes de cada pedido à AWS: regista a ação IAM (ex.: ses:SendEmail) da função que está a correr."""
    if CURRENT[0]:
        USED.setdefault(CURRENT[0], set()).add(f"{model.service_model.signing_name}:{model.name}")


@contextmanager
def running(function):
    CURRENT[0] = function
    try:
        yield getattr(app, function)
    finally:
        CURRENT[0] = None


@pytest.fixture()
def aws(monkeypatch):
    """A AWS falsa: a tabela, a user pool (o grupo admin, o administrador "chefe" e a conta "ana") e o remetente no SES.

    Devolve {nome: sub}. As chamadas feitas aqui não contam: só as das funções, dentro de running().
    """
    with mock_aws():
        boto3.setup_default_session()   # o moto troca a sessão por omissão: o gancho vai para a nova
        boto3.DEFAULT_SESSION.events.register("before-call", record)
        boto3.client("dynamodb").create_table(
            TableName="ledger-test",
            AttributeDefinitions=[{"AttributeName": "user_id", "AttributeType": "S"},
                                  {"AttributeName": "sk", "AttributeType": "S"}],
            KeySchema=[{"AttributeName": "user_id", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
            ProvisionedThroughput={"ReadCapacityUnits": 25, "WriteCapacityUnits": 25},
        )
        cognito = boto3.client("cognito-idp")
        rules = {"MinimumLength": 10, "RequireUppercase": True, "RequireLowercase": True, "RequireNumbers": True,
                 "RequireSymbols": False}   # as do terraform/modules/auth: a password temporária não tem símbolos
        pool = cognito.create_user_pool(PoolName="ledger-test", UsernameAttributes=["email"],
                                        Policies={"PasswordPolicy": rules})["UserPool"]["Id"]
        monkeypatch.setenv("USER_POOL_ID", pool)
        monkeypatch.setenv("SITE_URL", "https://exemplo.cloudfront.net")
        cognito.create_group(GroupName="admin", UserPoolId=pool)
        subs = {}
        for name in ("chefe", "ana"):
            u = cognito.admin_create_user(UserPoolId=pool, Username=f"{name}@example.com", MessageAction="SUPPRESS",
                                          UserAttributes=[{"Name": "email", "Value": f"{name}@example.com"},
                                                          {"Name": "email_verified", "Value": "true"}])["User"]
            subs[name] = next(a["Value"] for a in u["Attributes"] if a["Name"] == "sub")
        cognito.admin_add_user_to_group(UserPoolId=pool, Username="chefe@example.com", GroupName="admin")
        for address in ("ledger@example.com", "ana@example.com"):
            boto3.client("sesv2").create_email_identity(EmailIdentity=address)
        app._table = app._login_table = app._ses = app._cognito = None
        USED.clear()
        yield subs
        app._table = app._login_table = app._ses = app._cognito = None


def api(route, user, body=None, path=None):
    """Um pedido à função da API (app.handler), já autenticado; tem de dar 200."""
    claims = {"sub": user, "email": "ana@example.com", "email_verified": "true"}
    event = {"routeKey": route, "pathParameters": path, "body": json.dumps(body) if body is not None else None,
             "requestContext": {"authorizer": {"jwt": {"claims": claims}}}}
    with running("handler") as handler:
        r = handler(event, None)
    assert r["statusCode"] == 200, r
    return json.loads(r["body"]) if r["body"] else None


def admin(subs, route, email=None):
    """Um pedido do administrador "chefe" à função do separador Utilizadores (app.admin); tem de dar 200."""
    event = {"routeKey": route, "body": json.dumps({"email": email}) if email else None,
             "requestContext": {"authorizer": {"jwt": {"claims": {"sub": subs["chefe"], "cognito:groups": "[admin]"}}}}}
    with running("admin") as function:
        r = function(event, None)
    assert r["statusCode"] == 200, r
    return json.loads(r["body"])


def test_policies_are_read_from_the_terraform_code():
    """A leitura das políticas: as declarações, os Deny à parte e as ações só da chave Action (não das condições)."""
    assert policy_statements("auth", "PostLoginFunctionRolePolicy0") == [
        ("Allow", ["dynamodb:PutItem", "dynamodb:UpdateItem"])]
    statements = policy_statements("api", "AdminFunctionRolePolicy0")
    assert ("Deny", ["ses:DeleteEmailIdentity"]) in statements and len(statements) == 6
    assert "dynamodb:LeadingKeys" not in allowed_actions("admin")


def test_each_function_has_exactly_the_permissions_it_uses(aws):
    """Cada função corre os caminhos todos que chamam a AWS; as ações usadas = as permitidas no terraform/."""
    ana = aws["ana"]
    # API: gravar, ler, apagar (com as dependências) e as definições (o backup diário ligado, com o aviso do SES, e desligado)
    acc = api("POST /items", ana, {"items": [{"kind": "account", "name": "A", "opening_balance": 0,
                                               "opening_date": "2026-01-01"}]})["saved"][0]["id"]
    api("GET /data", ana)
    api("DELETE /items/{id}", ana, path={"id": acc})
    api("POST /items", ana, {"items": [{"kind": "property", "name": "Casa", "value": 1}]})
    api("POST /settings", ana, {"daily_backup": False})
    api("POST /settings", ana, {"daily_backup": True})
    api("GET /settings", ana)
    # o login (o Cognito chama a função depois de cada login com sucesso) e o texto do convite (não chama a AWS)
    with running("post_login") as post_login:
        post_login({"triggerSource": "PostAuthentication_Authentication", "userName": ana,
                    "request": {"userAttributes": {"sub": ana, "email": "ana@example.com"}}, "response": {}})
    with running("custom_message") as custom_message:
        custom_message({"triggerSource": "CustomMessage_AdminCreateUser", "response": {},
                        "request": {"userAttributes": {"email": "nova@example.com"}, "codeParameter": "{####}",
                                    "usernameParameter": "{username}"}})
    # o backup da meia-noite (a ana tem dados e o backup ligado)
    with running("daily_backup") as daily_backup:
        assert daily_backup({}, None) == {"sent": 1, "skipped": 0, "failed": 0}
    # o separador Utilizadores: a lista, criar e reenviar o convite, desativar, reativar, repor a password e apagar
    admin(aws, "GET /admin/users")
    admin(aws, "POST /admin/users/create", "nova@example.com")
    admin(aws, "POST /admin/users/resend-invite", "nova@example.com")
    admin(aws, "POST /admin/users/disable", "ana@example.com")
    admin(aws, "POST /admin/users/enable", "ana@example.com")
    admin(aws, "POST /admin/users/reset-password", "ana@example.com")
    admin(aws, "POST /admin/users/disable", "ana@example.com")
    admin(aws, "POST /admin/users/delete", "ana@example.com")

    for function, (module, _) in POLICIES.items():
        used, allowed = USED.get(function, set()), allowed_actions(function)
        assert used <= allowed, (f"{function}: o código usa {sorted(used - allowed)} sem permissão na política dela "
                                 f"(terraform/modules/{module})")
        assert allowed - used <= UNUSED_ON_PURPOSE.get(function, set()), (
            f"{function}: permissões sem uso {sorted(allowed - used - UNUSED_ON_PURPOSE.get(function, set()))} "
            f"(terraform/modules/{module}): tirá-las, ou pôr aqui o caminho que as usa")
    assert USED["handler"] and USED["admin"] and USED["daily_backup"] and USED["post_login"]
    assert "custom_message" not in USED   # o texto do convite não chama a AWS


def test_functions_only_write_their_own_logs():
    """Os logs: cada função só escreve no grupo de logs dela (sem a política gerida AWSLambdaBasicExecutionRole do SAM,
    que deixava escrever em qualquer grupo da conta e criar grupos)."""
    text = (ROOT / "terraform/modules/lambda/main.tf").read_text()
    assert "aws_iam_role_policy_attachment" not in text
    logs = re.search(r'resource "aws_iam_role_policy" "logs" \{.*?\n\}', text, re.S).group(0)
    assert re.search(r'Action\s*=\s*\["logs:CreateLogStream", "logs:PutLogEvents"\]', logs)
    assert re.search(r'Resource\s*=\s*"\$\{aws_cloudwatch_log_group\.this\.arn\}:\*"', logs)
