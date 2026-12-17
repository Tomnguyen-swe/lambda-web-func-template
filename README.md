# CatGPT

[Open CatGPT](https://6rv1nwv1l8kxqkfk.y3s.lambda-web.us-west-2.on.aws)

Use Node.js 24, npm, zip, Terraform 1.10+ and AWS credentials for the target account.
Run `npm ci` before building. Run `node test/verification.test.js` to test access token verification
using locally signed tokens.

## Local Terraform settings

On a fresh checkout, run `cp terraform/terraform.tfvars.example terraform/terraform.tfvars`
from the project root. Set `app_origin` to your deployed HTTPS URL without a trailing
slash. Keep the local file private and commit the example.

## Terraform state

The S3 backend uses `s3://sample-app-tf-state/sample-app/terraform.tfstate`
in us-west-2 with encryption and native S3 locking. Keep bucket versioning enabled.
This bucket is managed independently of the application.

For the initial move, run `terraform init -migrate-state` inside `terraform/` with
the original local state present. Confirm copying to an empty destination. If Terraform
finds an existing remote state, stop and compare it before overwriting anything.
Verify `terraform state list` before planning. After migration use `terraform init`
on new checkouts.

Keep .terraform/terraform.tfstate for backend metadata. S3 object versioning
preserves state history when enabled on the bucket.

## Managed login

After deploying, run `terraform output -raw managed_login_url` in the terraform
directory and open the returned URL. Anyone can choose **Sign up** on the Cognito
login page, enter an email address and password, and confirm the account with
the code sent by email. Invited users can still set their password on first login.

The callback at `/api/v1/auth/callback` exchanges the authorization code using PKCE.
Express checks the signed access token in an HTTP-only cookie before serving
the frontend or API. Sign out clears the browser cookie and ends Cognito managed login.
The app requests a new login when the access token expires. The Cognito browser
session may still allow automatic sign-in.

The production callback uses `app_origin` in terraform.tfvars. Keep it equal to
the HTTPS endpoint URL without a trailing slash if the endpoint changes.
For local development, run `terraform output -json auth_environment` from terraform/
after deployment. Copy the values to the root .env as KEY=value lines.
Leave COGNITO_PROFILE_SCOPE unset until the Cognito client allows the profile scope.
Local login defaults to openid and email.
Run `npm run dev` from the project root and open http://localhost:3000/.
Use localhost for the registered redirect and leave APP_ORIGIN unset locally.

## Renaming the Web Function

Changing the function name replaces the function and endpoint. The endpoint
label follows the function name, while AWS assigns the hostname. Plan for a
login interruption during the change. Run the deployment below, then run
`terraform output -raw endpoint_url` from the terraform directory. Set
`app_origin` in terraform.tfvars to that exact URL without a trailing slash.
Review a fresh plan and apply it to update Cognito and the Lambda revision.
Test sign-in and sign-out on the new URL before sharing it.

## Build and deploy

After Terraform is initialized, run `npm run deploy` from the project root to
rebuild `prod.zip` and review the Terraform changes before confirming the apply.
Running `terraform apply` directly reuses the existing ZIP.

For a saved plan, start from the project root and rebuild before planning.

```sh
npm run build
cd terraform
terraform init
terraform validate
terraform plan -out=deploy.tfplan
```

The build compiles TypeScript into `dist/`, packages the app and production
dependencies into `prod.zip` at the project root, then removes `dist/`.
Terraform uses the ZIP hash to detect changes and uploads new versions to S3
under the same key. Keep the ZIP unchanged between plan and apply.

Review the plan, then run `terraform apply deploy.tfplan` and
`terraform output -raw endpoint_url`. Commit `.terraform.lock.hcl` and keep local state backups private.

Terraform does not manage the old CLI-created roles, deployment artifacts or prior
revisions. Check these separately during cleanup. A nonempty versioned bucket can
block destruction until its remaining versions and delete markers are removed.

## Google sign-in and account linking

Register a Google web OAuth client with the Cognito domain from
`terraform -chdir=terraform output -json auth_environment` as its JavaScript
origin and that domain plus `/oauth2/idpresponse` as its redirect URI.
Set `TF_VAR_google_client_id` and `TF_VAR_google_client_secret` for every
Terraform run that manages Google login. Omitting both disables it.
Protect Terraform state and plans because they contain the secret.
Run `npm run build` to package both functions before planning.

On first Google sign-in the pre-sign-up Lambda looks up the email in this
email-based pool. It links matching verified Gmail addresses only for enabled,
confirmed native accounts. Existing non-Gmail matches must use their original
login. New verified addresses can register normally. Previously created
separate profiles are not merged.

Run `node --test test/link-google.test.js`. In staging, record a confirmed
Gmail user's Cognito sub, sign out, then use Google with the same address.
Check that the sub is unchanged and both login methods still work.
