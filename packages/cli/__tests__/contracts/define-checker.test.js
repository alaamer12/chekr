import { describe, expect, it } from "vitest";
import { defineChecker } from "../../src/contracts/define-checker.js";

function validChecker() {
  return {
    name: "colors",
    description: "Find raw colors",
    parameters: {
      message: { type: "string", default: "Use a token", description: "Issue message" },
      options: { type: "json", default: { nested: [true, null, 1] } },
    },
    prepare() {},
    run() {
      return { issues: [] };
    },
    dispose() {},
  };
}

describe("defineChecker", () => {
  it("returns the original plain checker object", () => {
    const checker = validChecker();
    expect(defineChecker(checker)).toBe(checker);
  });

  it.each([null, [], new Date(), () => {}])("rejects a non-plain checker: %s", (checker) => {
    expect(() => defineChecker(checker)).toThrow("Checker must be a plain object");
  });

  it("requires a name, description, and run function", () => {
    const name = validChecker();
    delete name.name;
    expect(() => defineChecker(name)).toThrow("Checker name must be a non-empty string");

    const description = validChecker();
    description.description = "";
    expect(() => defineChecker(description)).toThrow(
      "Checker description must be a non-empty string",
    );

    const run = validChecker();
    delete run.run;
    expect(() => defineChecker(run)).toThrow("Checker run must be a function");
  });

  it("rejects unknown fields and invalid lifecycle callbacks", () => {
    const unknown = validChecker();
    unknown.extra = true;
    expect(() => defineChecker(unknown)).toThrow('Unknown checker field "extra"');

    const prepare = validChecker();
    prepare.prepare = true;
    expect(() => defineChecker(prepare)).toThrow("Checker prepare must be a function");

    const dispose = validChecker();
    dispose.dispose = null;
    expect(() => defineChecker(dispose)).toThrow("Checker dispose must be a function");
  });

  it("validates parameter descriptor shape", () => {
    const parameters = validChecker();
    parameters.parameters = [];
    expect(() => defineChecker(parameters)).toThrow("parameters must be a plain object");

    const definition = validChecker();
    definition.parameters.message.extra = true;
    expect(() => defineChecker(definition)).toThrow('Unknown field "extra" at parameters.message');

    const type = validChecker();
    type.parameters.message.type = "array";
    expect(() => defineChecker(type)).toThrow("parameters.message.type must be one of");

    const validator = validChecker();
    validator.parameters.message.validate = true;
    expect(() => defineChecker(validator)).toThrow(
      "parameters.message.validate must be a function",
    );
  });

  it("validates declared default types without invoking custom validators", () => {
    let calls = 0;
    const checker = validChecker();
    checker.parameters.message.default = 1;
    checker.parameters.message.validate = () => {
      calls += 1;
    };

    expect(() => defineChecker(checker)).toThrow("parameters.message.default must be string");
    expect(calls).toBe(0);

    checker.parameters.message.default = "valid";
    expect(() => defineChecker(checker)).not.toThrow();
    expect(calls).toBe(0);
  });

  it("rejects non-JSON defaults", () => {
    const checker = validChecker();
    checker.parameters.options.default = { nested: new Date() };
    expect(() => defineChecker(checker)).toThrow("parameters.options.default must be json");
  });
});
