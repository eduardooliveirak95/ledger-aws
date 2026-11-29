# O site: um bucket S3 privado com os ficheiros do frontend, servido pelo CloudFront com HTTPS.

data "aws_region" "current" {}

# Bucket com os ficheiros do frontend. Totalmente privado: só o CloudFront lê.
resource "aws_s3_bucket" "frontend" {
  bucket = var.bucket_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "frontend" {
  bucket = aws_s3_bucket.frontend.id

  # Bloqueia qualquer forma de acesso público.
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Política do bucket: só o serviço CloudFront, e só ESTA distribuição, pode ler os ficheiros.
resource "aws_s3_bucket_policy" "frontend" {
  bucket = aws_s3_bucket.frontend.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.frontend.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.frontend.arn } }
    }]
  })
}

# OAC (Origin Access Control): o CloudFront assina os pedidos ao S3 para provar quem é.
resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "ledger-oac"
  description                       = "" # o CloudFormation não pôs descrição
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Cabeçalhos de segurança que o CloudFront junta a todas as respostas do site (grátis):
#   CSP              o browser só corre scripts do próprio site, só usa estilos e tipos de letra do próprio site e só fala com
#                    o Cognito e com a API (se alguém conseguisse meter HTML na página, o script não corria nem enviava dados)
#   HSTS             o browser passa a usar sempre HTTPS neste endereço, durante 1 ano
#   X-Frame-Options  a app não pode ser aberta dentro de outra página (proteção contra clickjacking)
#   nosniff          o browser não "adivinha" o tipo dos ficheiros
#   Referrer-Policy  o endereço da app não é enviado a outros sites
#   Permissions-Policy  sem câmara, microfone, localização...
# Na CSP, a API aparece como *.execute-api: o endereço exato criaria uma dependência circular (a API já depende do
# CloudFront por causa do CORS). 'unsafe-inline' nos estilos é preciso porque o HTML gerado pelo JavaScript usa style="...";
# nos scripts não há exceções. Um site novo (fontes, scripts, APIs) tem de entrar aqui e, até o deploy passar para o
# Terraform, também na CSP do template.yaml (é essa que está no site).
resource "aws_cloudfront_response_headers_policy" "security" {
  name    = "ledger-security-headers"
  comment = "Ledger security headers"

  security_headers_config {
    content_security_policy {
      override = true
      content_security_policy = join("; ", [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' data: blob:",
        "connect-src 'self' https://cognito-idp.${data.aws_region.current.region}.amazonaws.com https://*.execute-api.${data.aws_region.current.region}.amazonaws.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ])
    }

    strict_transport_security {
      override                   = true
      access_control_max_age_sec = 31536000
      include_subdomains         = true
    }

    frame_options {
      override     = true
      frame_option = "DENY"
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      override        = true
      referrer_policy = "no-referrer"
    }
  }

  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
      override = true
    }
  }
}

# Distribuição CloudFront (CDN): dá o URL https://xxxx.cloudfront.net e guarda cópias em cache.
resource "aws_cloudfront_distribution" "frontend" {
  enabled             = true
  comment             = "Ledger frontend"
  default_root_object = "index.html"     # abrir o URL sem caminho mostra o index.html
  price_class         = "PriceClass_100" # só pontos de presença da Europa e América do Norte (mais barato)
  http_version        = "http2"
  # O IPv6 está ligado na distribuição de produção (o template.yaml não o diz) e a omissão do Terraform é false: sem esta
  # linha, o import desligava-o.
  is_ipv6_enabled = true

  # De onde vêm os ficheiros: o bucket S3, através do OAC.
  origin {
    origin_id                = "s3-frontend"
    domain_name              = aws_s3_bucket.frontend.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }

  default_cache_behavior {
    target_origin_id           = "s3-frontend"
    viewer_protocol_policy     = "redirect-to-https" # http:// é redirecionado para https://
    allowed_methods            = ["GET", "HEAD"]     # o site é só de leitura
    cached_methods             = ["GET", "HEAD"]
    compress                   = true                                   # envia os ficheiros comprimidos (gzip/brotli)
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6" # política gerida "CachingOptimized"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # O certificado do *.cloudfront.net (sem domínio próprio).
  viewer_certificate {
    cloudfront_default_certificate = true
  }

  lifecycle {
    # Recriar a distribuição mudava o endereço do site.
    prevent_destroy = true
    # A distribuição de produção tem uma tag Name posta fora do template.yaml (o valor fica fora deste repositório público).
    # Sem isto, o import tirava-a. Sai na Fase 6, com as default_tags.
    ignore_changes = [tags, tags_all]
  }
}
