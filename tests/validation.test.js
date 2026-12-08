import { test } from "node:test";
import assert from "node:assert/strict";
import { usernameSchema, passwordSchema } from "../server/validation.js";

test("usernames accept 2–4 Chinese or Latin characters and reject out-of-range lengths", () => {
  for (const value of ["向南", "小向南呀", "Ab_1"])
    assert.equal(usernameSchema.parse(value), value);
  for (const value of ["向", "abcde", "a b", "<a>"])
    assert.equal(usernameSchema.safeParse(value).success, false);
});
test("passwords accept eight or more characters with uppercase, lowercase and a digit", () => {
  for (const value of ["Abcdef12", "MuchLongerPassword123"])
    assert.equal(passwordSchema.parse(value), value);
  for (const value of ["Abcde12", "abcdefgh1", "ABCDEFGH1", "Abcdefghi"])
    assert.equal(passwordSchema.safeParse(value).success, false);
});
