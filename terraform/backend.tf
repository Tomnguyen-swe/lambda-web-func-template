terraform {
  backend "s3" {
    bucket       = "sample-app-tf-state"
    key          = "sample-app/terraform.tfstate"
    region       = "us-west-2"
    encrypt      = true
    use_lockfile = true
  }
}
