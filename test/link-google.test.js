import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Supply the Lambda runtime dependency locally and exercise the deployed handler.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@aws-sdk/client-cognito-identity-provider") {
      return { shortCircuit: true, url: "data:text/javascript,export class CognitoIdentityProvider {}" };
    }
    return nextResolve(specifier, context);
  }
});
const { handler, preSignup } = await import("../triggers/link-google.mjs");
hooks.deregister();

const event = {
  triggerSource: "PreSignUp_ExternalProvider", userPoolId: "pool", userName: "Google_123",
  request: { userAttributes: { email: "Person@gmail.com", email_verified: "true" } }
};
function fixture(overrides = {}, attributes = {}) {
  const links = [];
  return {
    links,
    async adminGetUser(input) {
      assert.deepEqual(input, { UserPoolId: "pool", Username: "person@gmail.com" });
      return {
        Username: "original", Enabled: true, UserStatus: "CONFIRMED", ...overrides,
        UserAttributes: Object.entries({
          email: "person@gmail.com", email_verified: "true", ...attributes
        }).map(([Name, Value]) => ({ Name, Value }))
      };
    },
    async adminLinkProviderForUser(input) { links.push(input); }
  };
}

test("links Google subject to original user", async () => {
  const client = fixture();
  assert.equal(await preSignup(event, client), event);
  assert.deepEqual(client.links, [{
    UserPoolId: "pool",
    DestinationUser: { ProviderName: "Cognito", ProviderAttributeValue: "original" },
    SourceUser: { ProviderName: "Google", ProviderAttributeName: "Cognito_Subject", ProviderAttributeValue: "123" }
  }]);
});

test("native signup and new Google users pass through", async () => {
  const native = { triggerSource: "PreSignUp_SignUp" };
  assert.equal(await handler(native), native);
  const client = { adminGetUser() { throw { name: "UserNotFoundException" }; } };
  assert.equal(await preSignup(event, client), event);
});

test("rejects unsafe matches and lookup failures", async () => {
  for (const client of [
    fixture({ Enabled: false }), fixture({ UserStatus: "UNCONFIRMED" }),
    fixture({}, { email_verified: "false" }), fixture({}, { email: "other@gmail.com" }),
    fixture({}, { identities: '[{"providerName":"Google","userId":"456"}]' })
  ]) {
    await assert.rejects(preSignup(event, client));
    assert.equal(client.links.length, 0);
  }
  await assert.rejects(preSignup(event, { adminGetUser() { throw Error("timeout"); } }), /timeout/);
  await assert.rejects(preSignup({ ...event, userName: "Facebook_123" }, fixture()), /verified/);
  const copy = structuredClone(event);
  copy.request.userAttributes.email_verified = "false";
  await assert.rejects(preSignup(copy, fixture()), /verified/);
  copy.request.userAttributes = { email: "user@example.org", email_verified: "true" };
  await assert.rejects(preSignup(copy, {
    adminGetUser: () => fixture({}, { email: "user@example.org" }).adminGetUser({
      Username: "person@gmail.com", UserPoolId: "pool"
    })
  }), /existing account/);
});

test("retry skips identical link and propagates failed writes", async () => {
  const client = fixture({}, { identities: '[{"providerName":"Google","userId":"123"}]' });
  await preSignup(event, client);
  assert.equal(client.links.length, 0);
  await assert.rejects(preSignup(event, {
    ...fixture(), adminLinkProviderForUser() { throw Error("denied"); }
  }), /denied/);
});
