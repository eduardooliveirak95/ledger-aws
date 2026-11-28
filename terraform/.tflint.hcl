# TFLint (no job dos testes do GitHub Actions, sem credenciais da AWS): as regras recomendadas da linguagem Terraform, que
# vêm com o próprio tflint (sem plugins para descarregar).
plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
