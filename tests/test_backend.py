"""
Testes do backend. Correm contra um DynamoDB falso (biblioteca moto), por isso não
precisam de conta AWS nem de internet. O GitHub Actions corre-os antes de cada deploy.

    pip install -r requirements-dev.txt
    pytest -q
"""
import json
import os
import re
import sys
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

import pytest

# Credenciais e região falsas (o moto não as verifica) e o nome da tabela que a app espera.
# Tem de ser feito ANTES de importar a app, que lê TABLE_NAME.
os.environ.update(AWS_DEFAULT_REGION="eu-west-1", AWS_ACCESS_KEY_ID="test",
                  AWS_SECRET_ACCESS_KEY="test", TABLE_NAME="ledger-test", SENDER_EMAIL="ledger@example.com")
# Permite fazer "import app" a partir da pasta backend/
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

import boto3  # noqa: E402
from boto3.dynamodb.conditions import Key  # noqa: E402
from botocore.exceptions import ClientError  # noqa: E402
from moto import mock_aws  # noqa: E402

import app  # noqa: E402


@pytest.fixture()
def table():
    """Cria uma tabela DynamoDB falsa, igual à real (user_id + sk), para cada teste.

    Cada teste começa com a tabela vazia. app._table = None obriga a app a ligar-se
    a esta tabela nova em vez de reutilizar a do teste anterior.
    """
    with mock_aws():
        boto3.client("dynamodb").create_table(
            TableName="ledger-test",
            AttributeDefinitions=[{"AttributeName": "user_id", "AttributeType": "S"},
                                  {"AttributeName": "sk", "AttributeType": "S"}],
            KeySchema=[{"AttributeName": "user_id", "KeyType": "HASH"},
                       {"AttributeName": "sk", "KeyType": "RANGE"}],
            ProvisionedThroughput={"ReadCapacityUnits": 25, "WriteCapacityUnits": 25},
        )
        app._table = app._login_table = app._ses = app._cognito = None
        yield boto3.resource("dynamodb").Table("ledger-test")
        app._table = app._login_table = app._ses = app._cognito = None


def call(route, user="u1", body=None, path=None, email=None, verified=True):
    """Simula um pedido do API Gateway à Lambda (com o utilizador já autenticado) e devolve (código, corpo).

    Com email, o token traz também "email_verified" (o API Gateway entrega as claims como texto).
    """
    claims = {"sub": user, **({"email": email, "email_verified": "true" if verified else "false"} if email else {})}
    event = {"routeKey": route, "pathParameters": path,
             "body": json.dumps(body) if body is not None else None,
             "requestContext": {"authorizer": {"jwt": {"claims": claims}}}}
    r = app.handler(event, None)
    return r["statusCode"], (json.loads(r["body"]) if r["body"] else None)


def call_admin(groups=None, route="GET /admin/users", body=None, sub="admin-sub"):
    """Simula um pedido ao separador Utilizadores (função admin), com os grupos na claim do token."""
    claims = {"sub": sub, **({"cognito:groups": groups} if groups is not None else {})}
    r = app.admin({"routeKey": route, "body": json.dumps(body) if body is not None else None,
                   "requestContext": {"authorizer": {"jwt": {"claims": claims}}}}, None)
    return r["statusCode"], (json.loads(r["body"]) if r["body"] else None)


def save(items, user="u1", delete=None):
    """Atalho para POST /items que falha o teste se a resposta não for 200."""
    status, body = call("POST /items", user, {"items": items, "delete": delete or []})
    assert status == 200, body
    return body


def test_unauthenticated_request_is_rejected(table):
    """Um pedido sem as claims do JWT recebe 401."""
    assert app.handler({"routeKey": "GET /data"}, None)["statusCode"] == 401


def test_legacy_entries_are_migrated_once(table):
    """Os registos da versão antiga são convertidos no primeiro GET /data, e só uma vez."""
    for i, (d, t, a) in enumerate([("2026-08-01", "income", 1500), ("2026-08-03", "expense", 20.5),
                                   ("2026-08-05", "investment", 100)]):
        table.put_item(Item={"user_id": "u1", "sk": f"{d}_{i:016x}", "date": d, "type": t,
                             "category": "X", "description": "", "amount": Decimal(str(a))})
    _, d1 = call("GET /data")
    assert len(d1["accounts"]) == 1 and len(d1["transactions"]) == 2
    assert len(d1["investments"]) == 1 and len(d1["inv_moves"]) == 1
    _, d2 = call("GET /data")
    assert len(d2["transactions"]) == 2  # a segunda chamada não duplica nada


def test_users_only_see_their_own_data(table):
    """Isolamento: o utilizador u2 não vê a conta criada pelo u1."""
    save([{"kind": "account", "name": "Mine", "opening_balance": 0, "opening_date": "2026-01-01"}])
    _, other = call("GET /data", user="u2")
    assert other["accounts"] == []


def test_changing_a_date_moves_the_item(table):
    """Mudar a data de um movimento muda a sua chave: grava a nova e apaga a antiga."""
    acc = save([{"kind": "account", "name": "A", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    tx = save([{"kind": "transaction", "date": "2026-09-01", "account_id": acc, "direction": "out",
                "category": "Food", "amount": 10}])["saved"][0]
    r = save([dict(tx, date="2026-09-15")])
    assert r["deleted"] == [tx["id"]]
    assert r["saved"][0]["id"].startswith("TX_2026-09-15_")


def test_one_valuation_per_month(table):
    """Gravar o valor do mesmo investimento no mesmo mês substitui o anterior (não duplica)."""
    inv = save([{"kind": "investment", "name": "ETF"}])["saved"][0]["id"]
    save([{"kind": "valuation", "investment_id": inv, "month": "2026-09", "value": 100}])
    save([{"kind": "valuation", "investment_id": inv, "month": "2026-09", "value": 120}])
    _, d = call("GET /data")
    assert [v["value"] for v in d["valuations"]] == [120]


# O mesmo teste corre uma vez por cada item inválido desta lista
@pytest.mark.parametrize("bad", [
    {"kind": "transaction", "date": "not-a-date", "direction": "out", "amount": 1},
    {"kind": "transaction", "date": "2026-01-01", "direction": "sideways", "amount": 1},
    {"kind": "unknown"},
    {"kind": "valuation", "investment_id": "nope", "month": "2026-01", "value": 1},
    {"kind": "transaction", "date": "2026-01-01", "direction": "out", "amount": 1, "account_id": "ACC_" + "0" * 12,
     "tags": "a, b, c, d, e, f"},
    {"kind": "transaction", "date": "2026-01-01", "direction": "out", "amount": 1, "account_id": "ACC_" + "0" * 12, "tags": 5},
    {"kind": "transaction", "date": "2026-01-01", "direction": "out", "amount": 10, "account_id": "ACC_" + "0" * 12, "due": 11},
])
def test_invalid_items_are_rejected(table, bad):
    """Itens inválidos dão 400 com uma mensagem de erro."""
    status, body = call("POST /items", body={"items": [bad]})
    assert status == 400 and body["detail"]


def test_deleting_parents_cascades(table):
    """Apagar um crédito apaga também os saldos ligados; uma conta só se apaga sem movimentos e um investimento sem aportes,
    resgates nem valores (os dois fecham-se: "archived")."""
    s = save([{"kind": "account", "name": "A", "opening_balance": 0, "opening_date": "2026-01-01"},
              {"kind": "investment", "name": "ETF"},
              {"kind": "loan", "name": "Casa", "principal": 1000, "start_date": "2020-01-01"}])["saved"]
    acc, inv, loan = (x["id"] for x in s)
    save([{"kind": "transaction", "date": "2026-01-02", "account_id": acc, "direction": "in", "category": "S", "amount": 5},
          {"kind": "inv_move", "date": "2026-01-02", "investment_id": inv, "move": "contribution", "amount": 5},
          {"kind": "valuation", "investment_id": inv, "month": "2026-01", "value": 6},
          {"kind": "loan_balance", "loan_id": loan, "month": "2026-01", "balance": 900}])
    # a conta tem um movimento: não se apaga (fecha-se), e nada é apagado
    status, body = call("DELETE /items/{id}", path={"id": acc})
    assert status == 409 and "Conta fechada" in body["detail"]
    _, d = call("GET /data")
    assert len(d["accounts"]) == 1 and len(d["transactions"]) == 1
    # o mesmo se a conta for só o destino de uma transferência
    other = save([{"kind": "account", "name": "B", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    save([{"kind": "transaction", "date": "2026-01-03", "account_id": acc, "direction": "transfer", "to_account_id": other, "amount": 1}])
    assert call("DELETE /items/{id}", path={"id": other})[0] == 409
    # pelo POST /items (a lista "delete") também não; com os movimentos no mesmo pedido, sim
    status, body = call("POST /items", body={"items": [], "delete": [acc]})
    assert status == 409 and "Conta fechada" in body["detail"]
    _, d = call("GET /data")
    assert len(d["accounts"]) == 2 and len(d["transactions"]) == 2
    tx_other = next(t["id"] for t in d["transactions"] if t.get("to_account_id") == other)
    status, body = call("POST /items", body={"items": [], "delete": [other, tx_other]})
    assert status == 200 and sorted(body["deleted"]) == sorted([other, tx_other])
    other = save([{"kind": "account", "name": "B", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    # o investimento tem um aporte e um valor: não se apaga (fecha-se), nem pelo POST /items; só o aporte no mesmo pedido não
    # chega (o valor fica); com os dois, sim
    status, body = call("DELETE /items/{id}", path={"id": inv})
    assert status == 409 and "Investimento fechado" in body["detail"]
    _, d = call("GET /data")
    move, val = d["inv_moves"][0]["id"], d["valuations"][0]["id"]
    assert call("POST /items", body={"items": [], "delete": [inv]})[0] == 409
    assert call("POST /items", body={"items": [], "delete": [inv, move]})[0] == 409
    _, d = call("GET /data")
    assert len(d["investments"]) == 1 and len(d["inv_moves"]) == 1 and len(d["valuations"]) == 1
    status, body = call("POST /items", body={"items": [], "delete": [inv, move, val]})
    assert status == 200 and sorted(body["deleted"]) == sorted([inv, move, val])
    # só com um aporte (sem valores) também não; e só com um valor também não
    only_move = save([{"kind": "investment", "name": "Só aporte"}])["saved"][0]["id"]
    save([{"kind": "inv_move", "date": "2026-02-02", "investment_id": only_move, "move": "contribution", "amount": 5}])
    assert call("DELETE /items/{id}", path={"id": only_move})[0] == 409
    only_val = save([{"kind": "investment", "name": "Só valor"}])["saved"][0]["id"]
    save([{"kind": "valuation", "investment_id": only_val, "month": "2026-02", "value": 7}])
    assert call("DELETE /items/{id}", path={"id": only_val})[0] == 409
    _, d = call("GET /data")
    status, _ = call("POST /items", body={"items": [], "delete": [only_move, only_val] + [x["id"] for x in d["inv_moves"] + d["valuations"]]})
    assert status == 200
    # fechado, fica guardado (e reabre-se ao gravar sem ele)
    inv = save([{"kind": "investment", "name": "ETF", "archived": True}])["saved"][0]["id"]
    _, d = call("GET /data")
    assert d["investments"][0]["archived"] is True
    # sem movimentos, apaga-se
    for t in d["transactions"]:
        assert call("DELETE /items/{id}", path={"id": t["id"]})[0] == 200
    for pid in (acc, other, inv, loan):
        status, _ = call("DELETE /items/{id}", path={"id": pid})
        assert status == 200
    _, d = call("GET /data")
    assert all(not v for v in d.values())


def test_saving_deleted_items_again_restores_them_with_the_same_ids(table):
    """O "Anular" da app volta a gravar o que foi apagado: os ids ficam iguais, por isso as ligações não se perdem."""
    # (uma conta com movimentos já não se apaga: ver test_deleting_parents_cascades)
    acc = save([{"kind": "account", "name": "A", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]
    gasto = save([{"kind": "transaction", "date": "2026-01-02", "account_id": acc["id"], "direction": "out", "category": "Jantar",
                   "amount": 80, "due": 60, "tags": ["amigos"]}])["saved"][0]
    mbway = save([{"kind": "transaction", "date": "2026-01-03", "account_id": acc["id"], "direction": "in", "category": "MB WAY",
                   "amount": 60, "refund_of": gasto["id"]}])["saved"][0]
    # um movimento sozinho
    status, body = call("DELETE /items/{id}", path={"id": gasto["id"]})
    assert status == 200 and body["deleted"] == [gasto["id"]]
    back = save([gasto])["saved"][0]
    assert back["id"] == gasto["id"] and back["due"] == 60 and back["tags"] == ["amigos"]
    _, d = call("GET /data")
    assert {t["id"]: t.get("refund_of") for t in d["transactions"]} == {gasto["id"]: None, mbway["id"]: gasto["id"]}
    # um investimento vazio com uma reserva para uma meta (cascata): tudo de volta, com os mesmos ids (um com aportes ou valores
    # já não se apaga: ver test_deleting_parents_cascades)
    inv = save([{"kind": "investment", "name": "ETF", "inv_type": "ETF"}])["saved"][0]
    goal = save([{"kind": "goal", "name": "Férias", "target": 1000, "source": "reserve"}])["saved"][0]
    kid = save([{"kind": "reservation", "goal_id": goal["id"], "source_id": inv["id"], "move": "reserve", "amount": 50,
                 "date": "2026-01-04"}])["saved"][0]
    _, body = call("DELETE /items/{id}", path={"id": inv["id"]})
    assert sorted(body["deleted"]) == sorted([inv["id"], kid["id"]])
    saved = save([inv, kid])["saved"]
    assert sorted(x["id"] for x in saved) == sorted(body["deleted"])
    _, d = call("GET /data")
    assert [i["id"] for i in d["investments"]] == [inv["id"]] and d["reservations"][0]["source_id"] == inv["id"]


def test_loan_balance_keeps_payment_and_extra(table):
    """O saldo mensal guarda a prestação e a amortização extraordinária; extra vazio ou 0 não é gravado."""
    loan = save([{"kind": "loan", "name": "Casa", "principal": 100000, "start_date": "2024-01-15"}])["saved"][0]["id"]
    save([{"kind": "loan_balance", "loan_id": loan, "month": "2026-07", "balance": 90000, "payment": 500},
          {"kind": "loan_balance", "loan_id": loan, "month": "2026-08", "balance": 84700, "payment": 500, "extra": 5000},
          {"kind": "loan_balance", "loan_id": loan, "month": "2026-09", "balance": 84400, "payment": 480, "extra": ""}])
    _, d = call("GET /data")
    by_month = {b["month"]: b for b in d["loan_balances"]}
    assert by_month["2026-08"]["extra"] == 5000
    assert "extra" not in by_month["2026-07"] and "extra" not in by_month["2026-09"]
    status, _ = call("POST /items", body={"items": [{"kind": "loan_balance", "loan_id": loan, "month": "2026-10",
                                                     "balance": 84000, "extra": -1}]})
    assert status == 400


def test_loan_contract_end_date(table):
    """O fim do contrato é opcional, tem de ser uma data válida e depois do início."""
    ok = save([{"kind": "loan", "name": "Casa", "principal": 1000, "start_date": "2024-02-15", "end_date": "2064-01-15"},
               {"kind": "loan", "name": "Carro", "principal": 1000, "start_date": "2024-02-15", "end_date": ""}])["saved"]
    assert ok[0]["end_date"] == "2064-01-15" and "end_date" not in ok[1]
    status, _ = call("POST /items", body={"items": [{"kind": "loan", "name": "X", "principal": 1,
                                                     "start_date": "2024-02-15", "end_date": "2020-01-01"}]})
    assert status == 400


def test_property_value_and_optional_fields(table):
    """Um imóvel guarda o valor atual; compra e crédito associado são opcionais. Editar mantém o mesmo id."""
    loan = save([{"kind": "loan", "name": "Casa", "principal": 150000, "start_date": "2023-06-15"}])["saved"][0]["id"]
    s = save([{"kind": "property", "name": "Casa", "value": 250000, "purchase_price": 180000,
               "purchase_date": "2023-06-15", "loan_id": loan},
              {"kind": "property", "name": "Terreno", "prop_type": "Terreno", "value": "30000",
               "purchase_price": "", "purchase_date": "", "loan_id": ""}])["saved"]
    casa, terreno = s
    assert casa["id"].startswith("PROP_") and casa["value"] == 250000 and casa["loan_id"] == loan
    assert casa["prop_type"] == "Habitação própria"
    assert not {"purchase_price", "purchase_date", "loan_id"} & set(terreno)
    edited = save([dict(casa, value=260000)])["saved"][0]
    assert edited["id"] == casa["id"]
    _, d = call("GET /data")
    assert sorted(p["value"] for p in d["properties"]) == [30000, 260000]
    for bad in ({"kind": "property", "name": "X", "value": -1},
                {"kind": "property", "name": "", "value": 1},
                {"kind": "property", "name": "X", "value": 1, "loan_id": "nope"}):
        status, _ = call("POST /items", body={"items": [bad]})
        assert status == 400
    status, _ = call("DELETE /items/{id}", path={"id": casa["id"]})
    assert status == 200
    _, d = call("GET /data")
    assert [p["name"] for p in d["properties"]] == ["Terreno"]


def test_transfer_categories_are_renamed(table):
    """Entradas e saídas em "Transferências" passam a "Transferências in/out"; as transferências entre contas não mudam."""
    s = save([{"kind": "account", "name": "A", "opening_balance": 0, "opening_date": "2026-01-01"},
              {"kind": "account", "name": "B", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"]
    a, b = s[0]["id"], s[1]["id"]
    save([{"kind": "transaction", "date": "2026-09-01", "account_id": a, "direction": "in", "category": "Transferências", "amount": 10},
          {"kind": "transaction", "date": "2026-09-02", "account_id": a, "direction": "out", "category": "transferencia", "amount": 5},
          {"kind": "transaction", "date": "2026-09-03", "account_id": a, "direction": "transfer", "to_account_id": b, "amount": 7},
          {"kind": "transaction", "date": "2026-09-04", "account_id": a, "direction": "out", "category": "Supermercado", "amount": 3}])
    _, d = call("GET /data")
    cats = {t["amount"]: t["category"] for t in d["transactions"]}
    assert cats == {10: "Transferências in", 5: "Transferências out", 7: "Transferência", 3: "Supermercado"}
    _, d2 = call("GET /data")   # a segunda leitura não muda nada
    assert {t["amount"]: t["category"] for t in d2["transactions"]} == cats


def test_daily_backup_setting(table):
    """O backup diário começa desligado, liga-se e desliga-se por utilizador e não aparece nos dados."""
    boto3.client("sesv2").create_email_identity(EmailIdentity="eu@example.com")   # email já verificado no SES
    assert call("GET /settings") == (200, {"daily_backup": False, "previous_login": None})
    assert call("POST /settings", body={"daily_backup": True})[0] == 400              # conta sem email
    assert call("POST /settings", email="eu@example.com", body={"daily_backup": "sim"})[0] == 400
    assert call("POST /settings", email="eu@example.com", body={"daily_backup": True}) == (200, {"daily_backup": True})
    assert call("GET /settings") == (200, {"daily_backup": True, "previous_login": None})
    assert call("GET /settings", user="u2") == (200, {"daily_backup": False, "previous_login": None})
    _, d = call("GET /data")
    assert all(not v for v in d.values())
    assert call("POST /settings", email="eu@example.com", body={"daily_backup": False}) == (200, {"daily_backup": False})
    assert call("GET /settings") == (200, {"daily_backup": False, "previous_login": None})


def test_daily_backup_warns_if_the_email_cannot_receive(table, monkeypatch, capsys):
    """Ao ligar o backup diário, a resposta traz um aviso se o email ainda não pode receber os CSV
    (por verificar no Cognito ou no SES); o backup fica ligado na mesma e desligar nunca avisa."""
    sesv2 = boto3.client("sesv2")
    sesv2.create_email_identity(EmailIdentity="eu@example.com")     # o moto dá-o logo como verificado
    sesv2.create_email_identity(EmailIdentity="empresa.example")    # um domínio inteiro verificado também serve
    on = {"daily_backup": True}
    assert call("POST /settings", email="eu@example.com", body=on) == (200, {"daily_backup": True})
    assert call("POST /settings", email="ana@empresa.example", body=on) == (200, {"daily_backup": True})
    status, body = call("POST /settings", email="novo@example.com", body=on)        # nunca carregou no link do SES
    assert status == 200 and body["daily_backup"] is True and "link" in body["warning"]
    assert call("GET /settings") == (200, {"daily_backup": True, "previous_login": None})
    _, body = call("POST /settings", email="eu@example.com", verified=False, body=on)   # por verificar no Cognito
    assert "não está verificado" in body["warning"]
    assert call("POST /settings", email="novo@example.com", body={"daily_backup": False}) == (200, {"daily_backup": False})

    # se a consulta ao SES falhar por outro motivo: liga sem aviso, e o log só tem o código do erro (nunca o email)
    class BrokenSes:
        def get_email_identity(self, **kwargs):
            raise ClientError({"Error": {"Code": "AccessDeniedException", "Message": "novo@example.com"}}, "GetEmailIdentity")
    monkeypatch.setattr(app, "ses", lambda: BrokenSes())
    assert call("POST /settings", email="novo@example.com", body=on) == (200, {"daily_backup": True})
    logs = capsys.readouterr().out
    assert "AccessDeniedException" in logs and "@" not in logs


def test_backup_csv_headers_match_the_app():
    """Os cabeçalhos dos CSV do backup diário são iguais aos da app (FORMATS no csv.js), para o "Importar" os reconhecer."""
    js = (Path(__file__).resolve().parents[1] / "frontend" / "js" / "csv.js").read_text(encoding="utf-8")
    headers = [re.findall(r"'([^']*)'", h) for h in re.findall(r"header: \[([^\]]*)\]", js)]
    assert headers == list(app.BACKUP_FORMATS.values())


def test_backup_csv_neutralizes_formulas():
    """Texto começado por = + - @ leva uma ' à frente (o Excel não o corre como fórmula); os valores não mudam."""
    assert app.csv_cell("=HYPERLINK(\"x\")") == '"\'=HYPERLINK(""x"")"'
    assert [app.csv_cell(v) for v in ("+1", "-x", "@SUM(A1)", "\tx", "Renda", Decimal("-5"))] == \
        ["'+1", "'-x", "'@SUM(A1)", "'\tx", "Renda", "-5,00"]


def test_backup_day_is_the_day_that_just_ended():
    """À meia-noite de Portugal (23:00 UTC no verão, 00:00 UTC no inverno) o backup é do dia anterior."""
    assert app.backup_day(datetime(2026, 10, 4, 23, 0, 5, tzinfo=timezone.utc)) == "2026-10-04"
    assert app.backup_day(datetime(2027, 1, 5, 0, 0, 5, tzinfo=timezone.utc)) == "2027-01-04"


def test_transaction_tags_and_due(table):
    """Etiquetas (limpas, sem repetidas) e dinheiro a receber (só nos gastos, até ao valor, com o "de quem")."""
    acc = save([{"kind": "account", "name": "Ordem", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    save([{"kind": "transaction", "date": "2026-09-02", "account_id": acc, "direction": "out", "category": "Restauração",
           "amount": 80, "tags": [" Férias 2026 ", "casa", "férias 2026", ""], "due": 60, "due_paid": True, "due_from": " João Silva "},
          {"kind": "transaction", "date": "2026-09-03", "account_id": acc, "direction": "in", "category": "Outros",
           "amount": 60, "tags": "", "due": 10, "due_from": "Ana"}])
    _, d = call("GET /data")
    out, inn = sorted(d["transactions"], key=lambda t: t["date"])
    assert (out["tags"], out["due"], out["due_paid"], out["due_from"]) == (["Férias 2026", "casa"], 60, True, "João Silva")
    assert "tags" not in inn and "due" not in inn and "due_from" not in inn   # numa entrada não há "a receber"
    # o "de quem" só fica com um "a receber" e é cortado aos 60 caracteres
    save([{"kind": "transaction", "date": "2026-09-07", "account_id": acc, "direction": "out", "amount": 10, "due_from": "Ana"},
          {"kind": "transaction", "date": "2026-09-08", "account_id": acc, "direction": "out", "amount": 10, "due": 5, "due_from": "A" * 80}])
    _, d = call("GET /data")
    by_date = {t["date"]: t for t in d["transactions"]}
    assert "due_from" not in by_date["2026-09-07"] and by_date["2026-09-08"]["due_from"] == "A" * 60
    # o reembolso: só numa entrada, com um id de movimento válido
    save([{"kind": "transaction", "date": "2026-09-04", "account_id": acc, "direction": "in", "amount": 60, "refund_of": out["id"]},
          {"kind": "transaction", "date": "2026-09-05", "account_id": acc, "direction": "out", "amount": 5, "refund_of": out["id"]}])
    _, d = call("GET /data")
    by_date = {t["date"]: t for t in d["transactions"]}
    assert by_date["2026-09-04"]["refund_of"] == out["id"] and "refund_of" not in by_date["2026-09-05"]
    # no backup diário, o reembolso leva a data e o valor do gasto (os ids mudam ao importar)
    rows = dict(app.backup_files("u1", "2026-10-04"))["ledger-movimentos-2026-10-04.csv"].split("\r\n")
    assert next(r for r in rows if r.startswith("2026-09-04")).endswith(";2026-09-02 80,00")
    status, _ = call("POST /items", body={"items": [{"kind": "transaction", "date": "2026-09-06", "account_id": acc,
                                                     "direction": "in", "amount": 1, "refund_of": "nope"}]})
    assert status == 400


def test_backup_csv_content(table):
    """Os CSV gerados no servidor têm as mesmas colunas e o mesmo formato que os do botão "Backup"."""
    s = save([{"kind": "account", "name": "Ordem", "opening_balance": 0, "opening_date": "2026-01-01", "main": True},
              # fechada e com a marca de principal (de antes de fechar): no backup não é a principal
              {"kind": "account", "name": "Poupança", "opening_balance": 0, "opening_date": "2026-01-01", "archived": True, "main": True},
              {"kind": "investment", "name": "ETF", "inv_type": "ETF"},
              {"kind": "investment", "name": "Com ISIN", "inv_type": "ETF", "notes": "ISIN: IE0000000001"},
              {"kind": "investment", "name": "Sem registos", "inv_type": "PPR", "notes": "nota"},
              {"kind": "loan", "name": "Casa", "loan_type": "Habitação", "principal": 1000, "start_date": "2026-01-01",
               "rate": "3.125", "payment": 50, "lender": "Banco"}])["saved"]
    acc, sav, etf, isin, loan = s[0]["id"], s[1]["id"], s[2]["id"], s[3]["id"], s[5]["id"]
    save([{"kind": "transaction", "date": "2026-09-02", "account_id": acc, "direction": "out", "category": "Casa",
           "description": 'Renda; "set"', "amount": 1234.5, "tags": ["casa", "2026"], "due": 600, "due_from": "Ana"},
          {"kind": "transaction", "date": "2026-09-01", "account_id": acc, "direction": "transfer", "to_account_id": sav, "amount": 10},
          {"kind": "inv_move", "date": "2026-09-05", "investment_id": etf, "move": "contribution", "amount": 200},
          {"kind": "valuation", "investment_id": etf, "month": "2026-09", "value": 204.5},
          {"kind": "valuation", "investment_id": isin, "month": "2026-09", "value": 10},
          {"kind": "loan_balance", "loan_id": loan, "month": "2026-09", "balance": 950, "extra": 20},
          {"kind": "property", "name": "Apartamento", "value": 100000, "loan_id": loan}])
    files = dict(app.backup_files("u1", "2026-10-04"))
    assert list(files) == ["ledger-contas-2026-10-04.csv", "ledger-movimentos-2026-10-04.csv", "ledger-investimentos-2026-10-04.csv",
                           "ledger-creditos-2026-10-04.csv", "ledger-patrimonio-2026-10-04.csv"]
    # as contas levam o tipo, o saldo inicial, se estão fechadas e se são a principal (ordenadas por nome)
    assert files["ledger-contas-2026-10-04.csv"].split("\r\n")[0].endswith(";Fechada;Principal")
    assert files["ledger-contas-2026-10-04.csv"].split("\r\n")[1:] == [
        "Ordem;Conta à ordem;0,00;2026-01-01;não;sim", "Poupança;Conta à ordem;0,00;2026-01-01;sim;não"]
    # o "main" grava-se como verdadeiro ou falso (sem ele, falso)
    accs = {a["name"]: a for a in call("GET /data")[1]["accounts"]}
    assert (accs["Ordem"]["main"], accs["Poupança"]["main"]) == (True, True)
    assert save([{"kind": "account", "name": "Sem marca", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["main"] is False
    assert files["ledger-movimentos-2026-10-04.csv"].split("\r\n")[1:] == [
        "2026-09-01;Ordem;Transferência;Transferência;;10,00;Poupança;não;;;;;",
        '2026-09-02;Ordem;Saída;Casa;"Renda; ""set""";1234,50;;não;casa, 2026;600,00;Ana;não;']
    assert files["ledger-investimentos-2026-10-04.csv"].split("\r\n")[1:] == [
        # uma linha sem operação para os investimentos sem registos e para os que têm notas (as notas vão na descrição)
        ";Com ISIN;ETF;;;ISIN: IE0000000001", ";Sem registos;PPR;;;nota", "2026-09;Com ISIN;ETF;Valor;10,00;",
        "2026-09;ETF;ETF;Valor;204,50;", "2026-09-05;ETF;ETF;Aporte;200,00;"]
    # cada crédito começa por uma linha sem mês, com a prestação dele; nos meses, só a prestação registada nesse mês
    assert files["ledger-creditos-2026-10-04.csv"].split("\r\n")[1:] == [
        ";Casa;Habitação;;50,00;1000,00;2026-01-01;3,125;Banco;;",
        "2026-09;Casa;Habitação;950,00;;1000,00;2026-01-01;3,125;Banco;20,00;"]
    assert files["ledger-patrimonio-2026-10-04.csv"].split("\r\n")[1:] == ["Apartamento;Habitação própria;100000,00;;;Casa;"]
    assert app.backup_files("u2", "2026-10-04") == []   # sem dados, sem ficheiros


def test_daily_backup_emails_only_active_subscribers(table, monkeypatch, capsys):
    """O envio diário vai para o email do Cognito de quem ativou o backup; contas desativadas, sem dados
    ou com o email por verificar no Cognito são saltadas.

    Um email recusado pelo SES (por verificar) não trava os outros e o log não mostra o endereço.
    """
    cognito = boto3.client("cognito-idp")
    pool = cognito.create_user_pool(PoolName="ledger-test", UsernameAttributes=["email"])["UserPool"]["Id"]
    monkeypatch.setenv("USER_POOL_ID", pool)
    subs = {}
    for name in ("ativo", "vazio", "desativado", "desligado", "naoverificado", "emailnovo"):
        verified = "false" if name == "emailnovo" else "true"   # como fica depois de um administrador mudar o email pela AWS
        u = cognito.admin_create_user(UserPoolId=pool, Username=f"{name}@example.com",
                                      UserAttributes=[{"Name": "email", "Value": f"{name}@example.com"},
                                                      {"Name": "email_verified", "Value": verified}])["User"]
        subs[name] = next(a["Value"] for a in u["Attributes"] if a["Name"] == "sub")
    cognito.admin_disable_user(UserPoolId=pool, Username="desativado@example.com")
    sesv2 = boto3.client("sesv2")
    for addr in ("ledger@example.com", "ativo@example.com", "desativado@example.com", "desligado@example.com", "emailnovo@example.com"):
        sesv2.create_email_identity(EmailIdentity=addr)
    for name in ("ativo", "desativado", "desligado", "naoverificado", "emailnovo"):
        save([{"kind": "property", "name": "Casa", "value": 1}], user=subs[name])
    for name in ("ativo", "vazio", "desativado", "naoverificado", "emailnovo"):
        assert call("POST /settings", user=subs[name], email="token@example.com", body={"daily_backup": True})[0] == 200
    monkeypatch.setattr(app, "backup_day", lambda: "2026-10-04")
    # o SES do moto não verifica destinatários: simula a recusa de um email por verificar
    real_send = app.send_backup

    def send(sender, email, day, files):
        if email.startswith("naoverificado"):
            raise ClientError({"Error": {"Code": "MessageRejected", "Message": f"Email address is not verified: {email}"}}, "SendEmail")
        real_send(sender, email, day, files)
    monkeypatch.setattr(app, "send_backup", send)

    assert app.daily_backup({}, None) == {"sent": 1, "skipped": 3, "failed": 1}
    logs = capsys.readouterr().out
    assert "MessageRejected" in logs and "@" not in logs
    # teste à mão: só para um email (e só se for de quem ligou o backup); um evento estranho não estraga nada
    assert app.daily_backup({"only_email": " Ativo@Example.com "}, None) == {"sent": 1, "skipped": 0, "failed": 0}
    assert app.daily_backup({"only_email": "desligado@example.com"}, None) == {"sent": 0, "skipped": 0, "failed": 0}
    assert app.daily_backup("texto", None)["sent"] == 1
    from moto.core import DEFAULT_ACCOUNT_ID
    from moto.ses.models import ses_backends
    sent = ses_backends[DEFAULT_ACCOUNT_ID]["eu-west-1"].sent_messages
    assert len(sent) == 3   # o envio normal + o teste para um email + o evento estranho
    raw = sent[0].raw_data if hasattr(sent[0], "raw_data") else str(sent[0])
    assert "To: ativo@example.com" in raw and "BACKUP Ledger dia 04/10/2026" in raw
    assert "ledger-patrimonio-2026-10-04.csv" in raw


def test_daily_backup_failure_hides_the_aws_message(table, monkeypatch, capsys):
    """Se o backup falhar antes de chegar aos utilizadores (ex.: sem acesso ao Cognito), o log e o erro só têm o
    código: a mensagem da AWS pode ter ids e os logs desta função aparecem no workflow público "Test daily backup"."""
    assert call("POST /settings", user="u1", email="token@example.com", body={"daily_backup": True})[0] == 200
    capsys.readouterr()
    monkeypatch.setenv("SENDER_EMAIL", "ledger@example.com")
    monkeypatch.setenv("USER_POOL_ID", "eu-west-1_Segredo1")

    class DeniedCognito:
        def list_users(self, **kw):
            raise ClientError({"Error": {"Code": "AccessDeniedException",
                                         "Message": "arn:aws:iam::111122223333:role/x is not authorized on eu-west-1_Segredo1"}},
                              "ListUsers")
    monkeypatch.setattr(app, "cognito", lambda: DeniedCognito())
    with pytest.raises(RuntimeError) as err:
        app.daily_backup({}, None)
    assert str(err.value) == "daily_backup falhou: AccessDeniedException"
    assert err.value.__suppress_context__ and err.value.__cause__ is None   # sem a mensagem original encadeada
    out = capsys.readouterr().out
    assert json.loads(out) == {"daily_backup_error": "AccessDeniedException"}
    assert "Segredo" not in out and "111122223333" not in out


def test_bank_formats_are_saved_and_validated(table):
    """As colunas escolhidas para os CSV de um banco ficam guardadas; colunas inválidas dão erro."""
    acc = save([{"kind": "account", "name": "Banco X", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    cols = {"date": 0, "desc": 2, "amount": 3, "debit": -1, "credit": -1, "balance": 4}
    f = save([{"kind": "bank_format", "name": "Banco X", "signature": "data|data valor|descricao|montante|saldo",
               "columns": cols, "account_id": acc}])["saved"][0]
    assert f["id"].startswith("BFMT_") and f["columns"] == cols and f["account_id"] == acc
    _, d = call("GET /data")
    assert [x["name"] for x in d["bank_formats"]] == ["Banco X"]
    # atualizar mantém o id
    assert save([dict(f, name="Banco Y")])["saved"][0]["id"] == f["id"]
    for bad in ({"date": -1, "amount": 3}, {"date": 0}, {"date": "0", "amount": 1}, {"date": 0, "amount": 100}, {"date": 0, "amount": True}, "x"):
        status, _ = call("POST /items", body={"items": [{"kind": "bank_format", "name": "B", "signature": "s", "columns": bad}]})
        assert status == 400, bad
    # o backup não inclui os formatos (não são dados financeiros)
    assert not any("Banco Y" in content for _, content in app.backup_files("u1", "2026-10-04"))


def test_budgets_are_saved_and_validated(table):
    """Os orçamentos (limite por mês ou por ano de uma categoria de saídas) ficam guardados, atualizam-se e apagam-se."""
    b = save([{"kind": "budget", "category": "Restauração", "amount": "150.5"}])["saved"][0]
    assert b["id"].startswith("BUD_") and b["category"] == "Restauração" and b["amount"] == 150.5
    assert b["period"] == "month"   # sem period, é por mês (como os orçamentos antigos)
    _, d = call("GET /data")
    assert [(x["category"], x["amount"], x["period"]) for x in d["budgets"]] == [("Restauração", 150.5, "month")]
    # atualizar mantém o id; pode passar a ser por ano
    y = save([dict(b, amount=2000, period="year")])["saved"][0]
    assert y["id"] == b["id"] and y["period"] == "year" and y["amount"] == 2000
    for bad in ({"category": "", "amount": 10}, {"category": "Lazer", "amount": 0}, {"category": "Lazer", "amount": -5},
                {"category": "Lazer", "amount": "muito"}, {"category": "Lazer"}, {"id": "BUD_xyz", "category": "Lazer", "amount": 5},
                {"category": "Lazer", "amount": 5, "period": "week"}, {"category": "Lazer", "amount": 5, "period": ["year"]}):
        status, body = call("POST /items", body={"items": [{"kind": "budget", **bad}]})
        assert status == 400 and body["detail"], bad
    # o backup não inclui os orçamentos (tal como os formatos dos bancos)
    assert not any("Restauração" in content for _, content in app.backup_files("u1", "2026-10-13"))
    # apagar
    save([], delete=[b["id"]])
    _, d = call("GET /data")
    assert d["budgets"] == []


def test_goals_are_saved_and_validated(table):
    """As metas de poupança (com reservas ou com o património líquido) ficam guardadas, atualizam-se e apagam-se."""
    g = save([{"kind": "goal", "name": "Fundo de emergência", "target": "10000", "deadline": "2027-12", "source": "reserve"}])["saved"][0]
    assert g["id"].startswith("GOAL_") and g["target"] == 10000 and g["deadline"] == "2027-12" and g["source"] == "reserve"
    _, d = call("GET /data")
    assert [(x["name"], x["source"]) for x in d["goals"]] == [("Fundo de emergência", "reserve")]
    # atualizar mantém o id; sem prazo não se guarda "deadline"
    g2 = save([{"kind": "goal", "id": g["id"], "name": "Casa", "target": 30000, "source": "networth", "deadline": ""}])["saved"][0]
    assert g2["id"] == g["id"] and g2["source"] == "networth" and "deadline" not in g2
    base = {"kind": "goal", "name": "Meta", "target": 100, "source": "reserve"}
    for bad in ({"name": ""}, {"target": 0}, {"target": -5}, {"target": "muito"}, {"source": "selected"}, {"source": None},
                {"deadline": "2027-13"}, {"deadline": "dezembro"}, {"id": "GOAL_xyz"}):
        status, body = call("POST /items", body={"items": [{**base, **bad}]})
        assert status == 400 and body["detail"], bad
    # o backup não inclui as metas (tal como os orçamentos)
    assert not any("Casa" in content for _, content in app.backup_files("u1", "2026-10-19"))
    # reserva mensal planeada: valor > 0 e de onde (conta ou investimento); numa meta do património líquido não se guarda
    acc = "ACC_" + "a" * 12
    m = save([dict(base, monthly="300", monthly_source=acc)])["saved"][0]
    assert m["monthly"] == 300 and m["monthly_source"] == acc
    m2 = save([dict(base, id=m["id"], monthly="")])["saved"][0]
    assert "monthly" not in m2 and "monthly_source" not in m2
    nw = save([dict(base, source="networth", monthly=300, monthly_source=acc)])["saved"][0]
    assert "monthly" not in nw and "monthly_source" not in nw
    for bad in ({"monthly": 300}, {"monthly": 300, "monthly_source": "LOAN_000000000001"}, {"monthly": 300, "monthly_source": [acc]},
                {"monthly": 0, "monthly_source": acc}, {"monthly": -1, "monthly_source": acc}, {"monthly": "x", "monthly_source": acc}):
        status, body = call("POST /items", body={"items": [{**base, **bad}]})
        assert status == 400 and body["detail"], bad


def test_reservations_are_validated_and_deleted_with_their_goal_or_source(table):
    """As reservas (dinheiro de uma conta ou investimento posto de lado para uma meta) validam-se e apagam-se em cascata."""
    acc = save([{"kind": "account", "name": "Poupança", "opening_date": "2026-01-01"}])["saved"][0]
    acc2 = save([{"kind": "account", "name": "Ordem", "opening_date": "2026-01-01"}])["saved"][0]
    inv = save([{"kind": "investment", "name": "ETF"}])["saved"][0]
    g1, g2 = save([{"kind": "goal", "name": "Férias", "target": 2000, "source": "reserve"},
                   {"kind": "goal", "name": "Carro", "target": 9000, "source": "reserve"}])["saved"]
    res = lambda goal, src, amount, move="reserve", date="2026-10-01": {
        "kind": "reservation", "goal_id": goal["id"], "source_id": src["id"], "move": move, "amount": amount, "date": date}
    r1, r2, r3, r4 = save([res(g1, acc, "500"), res(g1, acc, 100, "release", "2026-10-05"), res(g2, inv, 300), res(g2, acc2, 50)])["saved"]
    assert r1["id"].startswith("GRES_2026-10-01_") and r1["amount"] == 500 and r1["move"] == "reserve" and r1["goal_id"] == g1["id"]
    assert r2["move"] == "release" and r3["source_id"] == inv["id"]
    # mudar a data muda a chave (mantém o hex) e apaga a antiga
    moved = save([dict(r1, date="2026-09-15")])["saved"][0]
    assert moved["id"].startswith("GRES_2026-09-15_") and moved["id"].endswith(r1["id"][-12:])
    _, d = call("GET /data")
    assert sorted(x["id"] for x in d["reservations"]) == sorted([moved["id"], r2["id"], r3["id"], r4["id"]])
    base = res(g1, acc, 10)
    for bad in ({"goal_id": "ACC_000000000001"}, {"goal_id": ""}, {"source_id": "LOAN_000000000001"}, {"source_id": ["ACC_000000000001"]},
                {"source_id": None}, {"move": "gastar"}, {"amount": 0}, {"amount": -3}, {"date": "2026-13-01"}, {"id": "GRES_xyz"}):
        status, body = call("POST /items", body={"items": [{**base, **bad}]})
        assert status == 400 and body["detail"], bad
    # o backup não inclui as reservas
    assert not any("reserve" in content for _, content in app.backup_files("u1", "2026-10-19"))
    # apagar uma meta apaga as reservas dela; apagar uma conta ou um investimento apaga as reservas feitas lá
    _, body = call("DELETE /items/{id}", path={"id": g1["id"]})
    assert sorted(body["deleted"]) == sorted([g1["id"], moved["id"], r2["id"]])
    _, body = call("DELETE /items/{id}", path={"id": inv["id"]})
    assert body["deleted"] == sorted([inv["id"], r3["id"]])
    _, body = call("DELETE /items/{id}", path={"id": acc2["id"]})
    assert body["deleted"] == sorted([acc2["id"], r4["id"]])
    _, d = call("GET /data")
    assert d["reservations"] == [] and [x["id"] for x in d["goals"]] == [g2["id"]]


def test_alloc_targets_are_saved_and_validated(table):
    """Os alvos da alocação (percentagem da carteira por tipo de investimento) ficam guardados, atualizam-se e apagam-se."""
    t = save([{"kind": "alloc_target", "inv_type": "ETF", "pct": "70"}])["saved"][0]
    assert t["id"].startswith("ALT_") and t["inv_type"] == "ETF" and t["pct"] == 70
    assert save([dict(t, pct=65.5)])["saved"][0]["id"] == t["id"]   # atualizar mantém o id
    base = {"kind": "alloc_target", "inv_type": "PPR", "pct": 20}
    for bad in ({"inv_type": ""}, {"pct": 0}, {"pct": -5}, {"pct": 100.01}, {"pct": "muito"}, {"pct": None}, {"id": "ALT_xyz"}):
        status, body = call("POST /items", body={"items": [{**base, **bad}]})
        assert status == 400 and body["detail"], bad
    assert save([dict(base, pct=100)])["saved"][0]["pct"] == 100
    # o backup não inclui os alvos (tal como os orçamentos)
    assert not any("ETF" in content for _, content in app.backup_files("u1", "2026-10-23"))
    save([], delete=[t["id"]])
    _, d = call("GET /data")
    assert [x["inv_type"] for x in d["alloc_targets"]] == ["PPR"]


def test_mov_filters_are_saved_and_validated(table):
    """Os filtros guardados dos Movimentos (nome, conta, categorias e pesquisa) ficam guardados, atualizam-se e apagam-se,
    e não vão para o backup."""
    acc = save([{"kind": "account", "name": "Ordem", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    f = save([{"kind": "mov_filter", "name": " Restaurantes ", "account_id": acc,
               "cat_out": [" Restauração ", "Restauração", "", "Café"], "search": "  #férias  "}])["saved"][0]
    assert f["id"].startswith("MFL_")
    assert (f["name"], f["account_id"], f["cat_in"], f["cat_out"], f["search"]) == ("Restaurantes", acc, [], ["Restauração", "Café"], "#férias")
    assert save([dict(f, name="Comer fora")])["saved"][0]["id"] == f["id"]   # atualizar mantém o id
    # sem conta, fica sem conta (todas); o nome, as categorias e a pesquisa são cortados
    g = save([{"kind": "mov_filter", "name": "x" * 80, "cat_in": ["y" * 80], "search": "z" * 150}])["saved"][0]
    assert "account_id" not in g and (g["name"], g["cat_in"], g["search"]) == ("x" * 60, ["y" * 60], "z" * 100)
    base = {"kind": "mov_filter", "name": "F"}
    for bad in ({"name": ""}, {"account_id": "nope"}, {"cat_in": "Salário"}, {"cat_out": [1]},
                {"cat_out": [f"c{i}" for i in range(101)]}, {"id": "MFL_xyz"}):
        status, body = call("POST /items", body={"items": [{**base, **bad}]})
        assert status == 400 and body["detail"], bad
    # o backup não inclui os filtros (tal como os orçamentos)
    assert not any("Comer fora" in content for _, content in app.backup_files("u1", "2026-11-17"))
    save([], delete=[f["id"]])
    _, d = call("GET /data")
    assert [x["name"] for x in d["mov_filters"]] == ["x" * 60]


def test_home_layout_is_saved_and_validated(table):
    """A página inicial à medida (ordem dos blocos e dos cartões e os escondidos) é uma só por utilizador, sem repetidos,
    só com ids simples, e não vai para o backup."""
    lay = save([{"kind": "layout", "blocks": ["goals", "cards", "goals", "alerts"], "cards": ["year", "mov"],
                 "hidden": ["chart", "prop"]}])["saved"][0]
    assert lay["id"] == "LAYOUT_home"
    assert (lay["blocks"], lay["cards"], lay["hidden"]) == (["goals", "cards", "alerts"], ["year", "mov"], ["chart", "prop"])
    # gravar outra vez (com ou sem o id) substitui a mesma: nunca há duas
    save([{"kind": "layout", "blocks": ["chart"]}])
    save([{"kind": "layout", "id": "LAYOUT_home", "hidden": []}])
    _, d = call("GET /data")
    assert [(x["id"], x["blocks"], x["hidden"]) for x in d["layouts"]] == [("LAYOUT_home", [], [])]
    for bad in ({"blocks": "goals"}, {"cards": ["Mov"]}, {"hidden": ["a b"]}, {"blocks": [1]}, {"cards": ["x" * 21]},
                {"blocks": [f"b{i}" for i in range(21)]}, {"id": "LAYOUT_other"}):
        status, body = call("POST /items", body={"items": [{"kind": "layout", **bad}]})
        assert status == 400 and body["detail"], bad
    assert call("GET /data", user="u2")[1]["layouts"] == []   # é só de quem a gravou
    assert not any("LAYOUT" in content or "chart" in content for _, content in app.backup_files("u1", "2026-11-22"))
    save([], delete=["LAYOUT_home"])
    assert call("GET /data")[1]["layouts"] == []


def test_month_close_is_saved_and_validated(table):
    """O fecho de um mês guarda as contas conferidas (sem repetidas) e se ficou fechado; um por mês, fora do backup."""
    acc = save([{"kind": "account", "name": "Ordem", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    c = save([{"kind": "month_close", "month": "2026-10", "accounts_ok": [acc, acc]}])["saved"][0]
    assert (c["id"], c["month"], c["accounts_ok"], c["closed"]) == ("MCL_2026-10", "2026-10", [acc], False)
    assert save([dict(c, closed=True)])["saved"][0]["closed"] is True
    save([{"kind": "month_close", "month": "2026-11"}])
    # mudar o mês muda a chave: o antigo é apagado (como num valor de um investimento)
    moved = save([{"kind": "month_close", "id": "MCL_2026-11", "month": "2026-09"}])
    assert moved["saved"][0]["id"] == "MCL_2026-09" and moved["deleted"] == ["MCL_2026-11"]
    for bad in ({"month": "2026-13"}, {"month": ""}, {"accounts_ok": ["nope"]}, {"accounts_ok": acc},
                {"accounts_ok": [acc] * 101}, {"closed": "sim"}, {"id": "MCL_10-2026"}):
        status, body = call("POST /items", body={"items": [{"kind": "month_close", "month": "2026-10", **bad}]})
        assert status == 400 and body["detail"], bad
    _, d = call("GET /data")
    assert sorted((x["month"], x["closed"]) for x in d["month_closes"]) == [("2026-09", False), ("2026-10", True)]
    assert not any("MCL_" in content for _, content in app.backup_files("u1", "2026-11-22"))


def test_request_size_limit(table):
    """Mais de 300 itens num pedido dá 400."""
    acc = save([{"kind": "account", "name": "A", "opening_balance": 0, "opening_date": "2026-01-01"}])["saved"][0]["id"]
    items = [{"kind": "transaction", "date": "2019-01-28", "account_id": acc, "direction": "out",
              "category": "C", "amount": i + 1} for i in range(301)]
    status, _ = call("POST /items", body={"items": items})
    assert status == 400


def login_event(sub, email):
    """Evento que o Cognito envia ao trigger "Post authentication" (só os campos que a app usa)."""
    return {"version": "1", "triggerSource": "PostAuthentication_Authentication", "userName": sub,
            "request": {"userAttributes": {"sub": sub, "email": email, "email_verified": "true"}}, "response": {}}


def test_logins_are_recorded(table):
    """Cada login fica na partição LOGIN (com prazo de 90 dias) e soma 1 na LAST_LOGIN; o Cognito recebe o evento de volta."""
    ev = login_event("u1", "ana@example.com")
    assert app.post_login(ev, None) is ev
    [login] = app.query_all(app.LOGIN_PK)
    assert login["sub"] == "u1" and login["email"] == "ana@example.com" and login["sk"] == f"{login['at']}_u1"
    days = (int(login["expires"]) - datetime.now(timezone.utc).timestamp()) / 86400
    assert 89.9 < days <= 90
    app.record_login("u1", "ana@example.com", datetime(2099, 1, 1, tzinfo=timezone.utc))
    assert len(app.query_all(app.LOGIN_PK)) == 2
    last = table.get_item(Key={"user_id": app.LAST_LOGIN_PK, "sk": "u1"})["Item"]
    assert last["logins"] == 2 and last["email"] == "ana@example.com" and last["at"] == "2099-01-01T00:00:00+00:00"
    # os logins não aparecem nos dados de ninguém
    assert call("GET /data", user="u1")[1]["transactions"] == []


def test_previous_login_is_shown_to_the_user(table):
    """O GET /settings traz o login antes do atual ("previous_login"): nenhum no primeiro login, e só o de quem pede."""
    assert call("GET /settings")[1]["previous_login"] is None   # ainda sem logins
    app.record_login("u1", "ana@example.com", datetime(2026, 11, 20, 21, 10, tzinfo=timezone.utc))
    assert call("GET /settings")[1]["previous_login"] is None   # o primeiro login não tem anterior
    app.record_login("u1", "ana@example.com", datetime(2026, 11, 22, 9, 30, tzinfo=timezone.utc))
    app.record_login("u2", "rui@example.com", datetime(2026, 11, 21, 8, 0, tzinfo=timezone.utc))
    assert call("GET /settings")[1]["previous_login"] == "2026-11-20T21:10:00+00:00"
    app.record_login("u2", "rui@example.com", datetime(2026, 11, 22, 8, 0, tzinfo=timezone.utc))
    assert call("GET /settings", user="u2")[1]["previous_login"] == "2026-11-21T08:00:00+00:00"
    assert call("GET /settings")[1]["previous_login"] == "2026-11-20T21:10:00+00:00"   # o da Ana não mudou
    last = table.get_item(Key={"user_id": app.LAST_LOGIN_PK, "sk": "u1"})["Item"]
    assert last["at"] == "2026-11-22T09:30:00+00:00" and last["logins"] == 2


def test_login_trigger_never_fails(table, monkeypatch, capsys):
    """Se o registo falhar, o login continua (o evento volta ao Cognito) e o log não mostra o email."""
    def broken(sub, email, now=None):
        raise ClientError({"Error": {"Code": "ProvisionedThroughputExceededException", "Message": email}}, "PutItem")
    monkeypatch.setattr(app, "record_login", broken)
    ev = login_event("u1", "ana@example.com")
    assert app.post_login(ev, None) is ev
    assert app.post_login({}, None) == {}   # evento estranho: não faz nada
    logs = capsys.readouterr().out
    assert "ProvisionedThroughputExceededException" in logs and "@" not in logs


@pytest.mark.parametrize("groups,expected", [
    ("[admin]", True), ("[outro admin]", True), ("outro,admin", True), (["admin"], True), ('["admin"]', True),
    ("[outro]", False), ("[administrators]", False), ("", False), (None, False), ([], False),
])
def test_admin_group_claim_formats(groups, expected):
    """O grupo vem no token como lista ou como texto (o API Gateway muda o formato); só "admin" conta."""
    assert app.is_admin({"cognito:groups": groups}) is expected


def test_admin_page_only_for_admins(table, monkeypatch):
    """Sem token: 401. Fora do grupo admin: 403. No grupo: lista os utilizadores e os logins."""
    cognito = boto3.client("cognito-idp")
    pool = cognito.create_user_pool(PoolName="ledger-test", UsernameAttributes=["email"])["UserPool"]["Id"]
    monkeypatch.setenv("USER_POOL_ID", pool)
    cognito.create_group(GroupName="admin", UserPoolId=pool)
    subs = {}
    for name in ("chefe", "ana", "bruno"):
        u = cognito.admin_create_user(UserPoolId=pool, Username=f"{name}@example.com", MessageAction="SUPPRESS",
                                      UserAttributes=[{"Name": "email", "Value": f"{name}@example.com"}])["User"]
        subs[name] = next(a["Value"] for a in u["Attributes"] if a["Name"] == "sub")
    cognito.admin_add_user_to_group(UserPoolId=pool, Username="chefe@example.com", GroupName="admin")
    cognito.admin_disable_user(UserPoolId=pool, Username="bruno@example.com")
    app.record_login(subs["ana"], "ana@example.com", datetime(2026, 10, 1, 9, 0, tzinfo=timezone.utc))
    app.record_login(subs["chefe"], "chefe@example.com", datetime(2026, 10, 2, 9, 0, tzinfo=timezone.utc))
    app.record_login(subs["ana"], "ana@example.com", datetime(2026, 10, 3, 9, 0, tzinfo=timezone.utc))
    app.record_login("apagado", "antigo@example.com", datetime(2026, 9, 30, 9, 0, tzinfo=timezone.utc))

    assert app.admin({"routeKey": "GET /admin/users"}, None)["statusCode"] == 401
    assert call_admin()[0] == 403
    assert call_admin("[outro]")[0] == 403
    assert call_admin("[admin]", route="GET /admin/nada")[0] == 404
    status, body = call_admin("[admin]")
    assert status == 200
    users = {u["email"]: u for u in body["users"]}
    assert [u["email"] for u in body["users"]] == ["ana@example.com", "bruno@example.com", "chefe@example.com"]
    assert users["chefe@example.com"]["admin"] and not users["ana@example.com"]["admin"]
    assert users["ana@example.com"]["logins"] == 2 and users["ana@example.com"]["last_login"].startswith("2026-10-03T09:00")
    assert users["bruno@example.com"]["enabled"] is False and users["bruno@example.com"]["last_login"] is None
    assert users["ana@example.com"]["status"] == "FORCE_CHANGE_PASSWORD" and users["ana@example.com"]["created"]
    assert "sub" not in json.dumps(body)
    # mais recente primeiro; a conta apagada fica com o email que tinha
    assert [(x["at"][:10], x["email"]) for x in body["logins"]] == [
        ("2026-10-03", "ana@example.com"), ("2026-10-02", "chefe@example.com"),
        ("2026-10-01", "ana@example.com"), ("2026-09-30", "antigo@example.com")]


def test_normal_api_has_no_admin_routes(table):
    """A API normal não responde às rotas de administração (são de outra função, com outras permissões)."""
    assert call("GET /admin/users")[0] == 404
    for action in ("create", "resend-invite", "disable", "enable", "reset-password", "delete"):
        assert call(f"POST /admin/users/{action}", body={"email": "ana@example.com"})[0] == 404


@pytest.fixture()
def pool(table, monkeypatch):
    """User pool falsa com o grupo admin, o administrador "chefe" e a conta normal "ana" (já com a password dela).

    Devolve (id da pool, {nome: sub}).
    """
    cognito = boto3.client("cognito-idp")
    rules = {"MinimumLength": 10, "RequireUppercase": True, "RequireLowercase": True, "RequireNumbers": True,
             "RequireSymbols": False}   # as mesmas regras do terraform/modules/auth (password_policy)
    pool_id = cognito.create_user_pool(PoolName="ledger-test", UsernameAttributes=["email"],
                                       Policies={"PasswordPolicy": rules})["UserPool"]["Id"]
    monkeypatch.setenv("USER_POOL_ID", pool_id)
    cognito.create_group(GroupName="admin", UserPoolId=pool_id)
    subs = {}
    for name in ("chefe", "ana"):
        u = cognito.admin_create_user(UserPoolId=pool_id, Username=f"{name}@example.com", MessageAction="SUPPRESS",
                                      UserAttributes=[{"Name": "email", "Value": f"{name}@example.com"}])["User"]
        subs[name] = next(a["Value"] for a in u["Attributes"] if a["Name"] == "sub")
    cognito.admin_add_user_to_group(UserPoolId=pool_id, Username="chefe@example.com", GroupName="admin")
    cognito.admin_set_user_password(UserPoolId=pool_id, Username="ana@example.com", Password="Abcdefgh12", Permanent=True)
    return pool_id, subs


def act(subs, action, email):
    """O administrador "chefe" faz uma ação numa conta: POST /admin/users/<action> {"email": ...}."""
    return call_admin("[admin]", route=f"POST /admin/users/{action}", body={"email": email}, sub=subs["chefe"])


def cognito_user(pool_id, email):
    return boto3.client("cognito-idp").admin_get_user(UserPoolId=pool_id, Username=email)


def test_admin_creates_normal_accounts_with_an_invite(pool, monkeypatch, capsys):
    """Criar conta: fica com password temporária, email verificado e fora de qualquer grupo; pede ao SES a
    verificação do email. 409 se já existir, 400 se o email não servir. O log não tem emails."""
    pool_id, subs = pool
    assert act(subs, "create", " Nova@Example.com ") == (200, {"ok": True})
    u = cognito_user(pool_id, "nova@example.com")
    attrs = {a["Name"]: a["Value"] for a in u["UserAttributes"]}
    assert u["UserStatus"] == "FORCE_CHANGE_PASSWORD" and attrs["email"] == "nova@example.com"
    assert attrs["email_verified"] == "true"
    assert boto3.client("cognito-idp").admin_list_groups_for_user(
        UserPoolId=pool_id, Username="nova@example.com")["Groups"] == []
    assert boto3.client("sesv2").get_email_identity(EmailIdentity="nova@example.com")["IdentityType"] == "EMAIL_ADDRESS"

    assert act(subs, "create", "nova@example.com")[0] == 409
    assert act(subs, "create", "Ana@example.com")[0] == 409
    for bad in (None, "", "sem-arroba", "a b@example.com", 'a"b@example.com', "x" * 250 + "@example.com", 5):
        assert act(subs, "create", bad)[0] == 400
    assert call_admin("[outro]", route="POST /admin/users/create", body={"email": "outra@example.com"})[0] == 403

    # se o pedido ao SES falhar, a conta fica criada e a resposta traz um aviso
    class FailingSes:
        def create_email_identity(self, **kw):
            raise ClientError({"Error": {"Code": "LimitExceededException", "Message": "x@example.com"}}, "CreateEmailIdentity")
    monkeypatch.setattr(app, "ses", lambda: FailingSes())
    status, body = act(subs, "create", "terceira@example.com")
    assert status == 200 and "backup diário" in body["warning"]
    assert cognito_user(pool_id, "terceira@example.com")["UserStatus"] == "FORCE_CHANGE_PASSWORD"

    out = capsys.readouterr().out
    assert out.count('"admin_action": "create"') == 2 and "@" not in out


def test_admin_resends_the_invite_only_before_the_first_login(pool):
    """Reenviar o convite: só para contas que ainda não escolheram a password e que não estão desativadas."""
    pool_id, subs = pool
    assert act(subs, "create", "nova@example.com")[0] == 200
    assert act(subs, "resend-invite", "nova@example.com") == (200, {"ok": True})
    assert act(subs, "resend-invite", "ana@example.com")[0] == 409        # já escolheu a password
    assert act(subs, "disable", "nova@example.com")[0] == 200
    assert act(subs, "resend-invite", "nova@example.com")[0] == 409       # desativada
    assert act(subs, "resend-invite", "ninguem@example.com")[0] == 404


def test_admin_disables_enables_and_resets_normal_accounts(pool, capsys):
    """Desativar, reativar e repor a password (fica temporária e só aparece na resposta)."""
    pool_id, subs = pool
    assert act(subs, "disable", "ana@example.com") == (200, {"ok": True})
    assert cognito_user(pool_id, "ana@example.com")["Enabled"] is False
    assert act(subs, "enable", "ana@example.com") == (200, {"ok": True})
    assert cognito_user(pool_id, "ana@example.com")["Enabled"] is True

    status, body = act(subs, "reset-password", "ana@example.com")
    password = body["temporary_password"]
    assert status == 200 and len(password) == 14
    assert re.search(r"[a-z]", password) and re.search(r"[A-Z]", password) and re.search(r"\d", password)
    assert cognito_user(pool_id, "ana@example.com")["UserStatus"] == "FORCE_CHANGE_PASSWORD"

    out = capsys.readouterr().out
    actions = [json.loads(line) for line in out.splitlines() if "admin_action" in line]
    assert [a["admin_action"] for a in actions] == ["disable", "enable", "reset-password"]
    assert all(a == {"admin_action": a["admin_action"], "by": subs["chefe"], "user": subs["ana"]} for a in actions)
    assert password not in out and "@" not in out


def test_admin_actions_never_touch_admin_accounts(pool):
    """Contas de administrador (incluindo a própria) só se mudam pela AWS: 403 e ficam iguais.
    Quem não é administrador recebe 403; um email que não existe dá 404."""
    pool_id, subs = pool
    cognito = boto3.client("cognito-idp")
    cognito.admin_create_user(UserPoolId=pool_id, Username="outro@example.com", MessageAction="SUPPRESS",
                              UserAttributes=[{"Name": "email", "Value": "outro@example.com"}])
    cognito.admin_add_user_to_group(UserPoolId=pool_id, Username="outro@example.com", GroupName="admin")
    for action in ("resend-invite", "disable", "enable", "reset-password", "delete"):
        for email in ("chefe@example.com", "outro@example.com"):
            assert act(subs, action, email)[0] == 403
        assert act(subs, action, "ninguem@example.com")[0] == 404
        assert call_admin(None, route=f"POST /admin/users/{action}", body={"email": "ana@example.com"})[0] == 403
    # mesmo desativada, uma conta de administrador não se apaga pela app
    cognito.admin_disable_user(UserPoolId=pool_id, Username="outro@example.com")
    assert act(subs, "delete", "outro@example.com")[0] == 403
    assert cognito_user(pool_id, "chefe@example.com")["Enabled"] is True
    assert cognito_user(pool_id, "outro@example.com")["UserStatus"] == "FORCE_CHANGE_PASSWORD"
    assert cognito_user(pool_id, "ana@example.com")["UserStatus"] == "CONFIRMED"


def keys_of(table, user):
    return [i["sk"] for i in table.query(KeyConditionExpression=Key("user_id").eq(user))["Items"]]


def test_admin_deletes_disabled_accounts_with_all_their_data(pool, table, monkeypatch, capsys):
    """Apagar: só contas desativadas (409 se estiver ativa). Apaga a conta, todos os dados dela, o backup diário,
    o último login e o email no SES; os logins ficam até ao TTL e os outros utilizadores ficam iguais.
    Na partição do utilizador só se pedem as chaves (a permissão IAM só deixa isso). O log não tem emails."""
    pool_id, subs = pool
    ana, chefe = subs["ana"], subs["chefe"]
    with table.batch_writer() as bw:
        for i in range(60):
            bw.put_item(Item={"user_id": ana, "sk": f"TX_2026-10-01_{i:04x}", "amount": Decimal("12.5")})
        bw.put_item(Item={"user_id": ana, "sk": "ACC_0001", "name": "Conta"})
        bw.put_item(Item={"user_id": chefe, "sk": "ACC_0002", "name": "Outra"})
        bw.put_item(Item={"user_id": app.DAILY_BACKUP_PK, "sk": ana})
        bw.put_item(Item={"user_id": app.DAILY_BACKUP_PK, "sk": chefe})
    app.record_login(ana, "ana@example.com")
    app.record_login(chefe, "chefe@example.com")
    boto3.client("sesv2").create_email_identity(EmailIdentity="ana@example.com")

    assert act(subs, "delete", "ana@example.com")[0] == 409      # ainda ativa: nada muda
    assert len(keys_of(table, ana)) == 61 and cognito_user(pool_id, "ana@example.com")["Enabled"] is True

    queries = []
    real_query = app.table().query
    monkeypatch.setattr(app.table(), "query", lambda **kw: queries.append(kw) or real_query(**kw))
    assert act(subs, "disable", "ana@example.com")[0] == 200
    assert act(subs, "delete", "ana@example.com") == (200, {"ok": True})

    with pytest.raises(ClientError):
        cognito_user(pool_id, "ana@example.com")
    assert keys_of(table, ana) == []
    assert keys_of(table, app.DAILY_BACKUP_PK) == [chefe]
    assert keys_of(table, app.LAST_LOGIN_PK) == [chefe]
    logins = table.query(KeyConditionExpression=Key("user_id").eq(app.LOGIN_PK))["Items"]
    assert sorted(i["sub"] for i in logins) == sorted([ana, chefe])     # os logins ficam até ao TTL
    assert keys_of(table, chefe) == ["ACC_0002"]
    with pytest.raises(ClientError):
        boto3.client("sesv2").get_email_identity(EmailIdentity="ana@example.com")
    assert queries and all(q["Select"] == "SPECIFIC_ATTRIBUTES" and q["ProjectionExpression"] == "sk" for q in queries)

    assert act(subs, "delete", "ana@example.com")[0] == 404
    out = capsys.readouterr().out
    actions = [json.loads(line) for line in out.splitlines() if "admin_action" in line]
    assert actions[-1] == {"admin_action": "delete", "by": chefe, "user": ana}
    assert "@" not in out


def test_admin_delete_warns_if_the_email_stays_in_ses(pool, monkeypatch, capsys):
    """Se o SES falhar, a conta e os dados são apagados na mesma e a resposta traz um aviso (sem email no log).
    Um email que já não está no SES não é um erro."""
    pool_id, subs = pool
    assert act(subs, "disable", "ana@example.com")[0] == 200
    assert act(subs, "create", "nova@example.com")[0] == 200
    boto3.client("sesv2").delete_email_identity(EmailIdentity="nova@example.com")
    assert act(subs, "disable", "nova@example.com")[0] == 200

    class Ses:
        def __init__(self, code):
            self.code = code

        def delete_email_identity(self, **kw):
            raise ClientError({"Error": {"Code": self.code, "Message": kw["EmailIdentity"]}}, "DeleteEmailIdentity")
    monkeypatch.setattr(app, "ses", lambda: Ses("NotFoundException"))
    assert act(subs, "delete", "nova@example.com") == (200, {"ok": True})
    monkeypatch.setattr(app, "ses", lambda: Ses("TooManyRequestsException"))
    status, body = act(subs, "delete", "ana@example.com")
    assert status == 200 and "SES" in body["warning"]
    with pytest.raises(ClientError):
        cognito_user(pool_id, "ana@example.com")
    out = capsys.readouterr().out
    assert '"admin_ses_error": "TooManyRequestsException"' in out and "@" not in out


def test_temporary_passwords_follow_the_pool_rules():
    """14 caracteres, com minúsculas, maiúsculas e números, sem os que se confundem (0/O, 1/l/I)."""
    for _ in range(300):
        pw = app.temp_password()
        assert len(pw) == 14 and re.search(r"[a-z]", pw) and re.search(r"[A-Z]", pw) and re.search(r"\d", pw)
        assert not set(pw) & set("0O1lI")


def test_invite_email_in_portuguese_with_the_site(monkeypatch):
    """O convite das contas novas leva o endereço do site, o email e os dois marcadores do Cognito.
    As outras mensagens ficam iguais e um erro nunca sai da função (o Cognito usa o texto por omissão)."""
    monkeypatch.setenv("SITE_URL", "https://exemplo.cloudfront.net")
    event = {"triggerSource": "CustomMessage_AdminCreateUser",
             "request": {"userAttributes": {"email": "nova@example.com"}, "codeParameter": "{####}",
                         "usernameParameter": "{username}"},
             "response": {"emailSubject": None, "emailMessage": None, "smsMessage": None}}
    out = app.custom_message(json.loads(json.dumps(event)))
    msg = out["response"]["emailMessage"]
    assert out["response"]["emailSubject"] == "Convite para o Ledger"
    for text in ("{####}", "{username}", "https://exemplo.cloudfront.net", "nova@example.com", "7 dias"):
        assert text in msg

    other = {"triggerSource": "CustomMessage_ForgotPassword", "request": {"codeParameter": "{####}"},
             "response": {"emailSubject": None, "emailMessage": None}}
    assert app.custom_message(json.loads(json.dumps(other))) == other
    assert app.custom_message({"triggerSource": "CustomMessage_AdminCreateUser"}) == {
        "triggerSource": "CustomMessage_AdminCreateUser"}
    monkeypatch.delenv("SITE_URL")
    assert app.custom_message(json.loads(json.dumps(event))) == event


def test_shell_scripts_are_executable():
    """Os .sh correm-se com ./… (Linux, Mac e CloudShell): têm de começar pelo bash, ter fins de linha do Linux (com
    CRLF, o ./… dá "No such file or directory"; quem os garante é o .gitattributes) e estar marcados como executáveis
    no git (git update-index --chmod=+x). No Windows (onde se usam os .ps1) não há permissão de execução nos ficheiros,
    por isso lá confere-se tudo menos isso."""
    root = Path(__file__).resolve().parents[1]
    scripts = sorted(root.glob("*.sh"))
    assert {p.name for p in scripts} >= {"create-user.sh", "deploy.sh", "make-admin.sh"}
    for p in scripts:
        data = p.read_bytes()       # em bytes, porque o read_text() converte CRLF em LF e o teste não dava pela diferença
        assert data.startswith(b"#!/usr/bin/env bash\n") and b"\r\n" not in data, p.name
        data.decode("utf-8")        # as mensagens têm acentos: noutra codificação saíam estragadas no CloudShell
        if os.name != "nt":
            assert os.access(p, os.X_OK), f"{p.name} sem permissão de execução"
