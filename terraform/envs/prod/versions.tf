terraform {
  required_version = "~> 1.17.2"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.73"
    }
    # Faz o zip do código das funções (backend/app.py).
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.8"
    }
  }
}
