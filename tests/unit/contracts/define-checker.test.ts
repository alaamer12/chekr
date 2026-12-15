import { describe, expect, it } from "vitest";
import { defineChecker } from "../../../src/contracts/define-checker.ts";
import { must } from "../../support/must.ts";

interface ParameterFixture {
  type?: unknown;
  default?: unknown;
  description?: unknown;
  validate?: unknown;
  [key: string]: unknown;
}

interface CheckerFixture {
  name?: unknown;
  description?: unknown;
  parameters?: unknown;
  prepare?: unknown;
  run?: unknown;
  dispose?: unknown;
  [key: string]: unknown;
}

function validChecker(): CheckerFixture {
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

function parameter(checker: CheckerFixture, name: string): ParameterFixture {
  return must((checker.parameters as Record<string, ParameterFixture>)[name], `parameter ${name}`);
}

describe("defineChecker", () => {
  it("returns the original plain checker object", () => {
    const checker = validChecker();
    expect(defineChecker(checker as never)).toBe(checker);
  });

  it.each([null, [], new Date(), () => {}])("rejects a non-plain checker: %s", (checker) => {
    expect(() => defineChecker(checker as never)).toThrow("Checker must be a plain object");
  });

  it("requires a name, description, and run function", () => {
    const name = validChecker();
    delete name.name;
    expect(() => defineChecker(name as never)).toThrow("Checker name must be a non-empty string");

    const description = validChecker();
    description.description = "";
    expect(() => defineChecker(description as never)).toThrow(
      "Checker description must be a non-empty string",
    );

    const run = validChecker();
    delete run.run;
    expect(() => defineChecker(run as never)).toThrow("Checker run must be a function");
  });

  it("rejects unknown fields and invalid lifecycle callbacks", () => {
    const unknown = validChecker();
    unknown["extra"] = true;
    expect(() => defineChecker(unknown as never)).toThrow('Unknown checker field "extra"');

    const prepare = validChecker();
    prepare.prepare = true;
    expect(() => defineChecker(prepare as never)).toThrow("Checker prepare must be a function");

    const dispose = validChecker();
    dispose.dispose = null;
    expect(() => defineChecker(dispose as never)).toThrow("Checker dispose must be a function");
  });

  it("validates parameter descriptor shape", () => {
    const parameters = validChecker();
    parameters.parameters = [];
    expect(() => defineChecker(parameters as never)).toThrow("parameters must be a plain object");

    const definition = validChecker();
    parameter(definition, "message")["extra"] = true;
    expect(() => defineChecker(definition as never)).toThrow(
      'Unknown field "extra" at Checker.parameters.message',
    );

    const type = validChecker();
    parameter(type, "message").type = "array";
    expect(() => defineChecker(type as never)).toThrow("parameters.message.type must be one of");

    const validator = validChecker();
    parameter(validator, "message").validate = true;
    expect(() => defineChecker(validator as never)).toThrow(
      "parameters.message.validate must be a function",
    );
  });

  it("validates declared default types without invoking custom validators", () => {
    let calls = 0;
    const checker = validChecker();
    parameter(checker, "message").default = 1;
    parameter(checker, "message").validate = () => {
      calls += 1;
    };

    expect(() => defineChecker(checker as never)).toThrow(
      "parameters.message.default must be string",
    );
    expect(calls).toBe(0);

    parameter(checker, "message").default = "valid";
    expect(() => defineChecker(checker as never)).not.toThrow();
    expect(calls).toBe(0);
  });

  it("rejects non-JSON defaults", () => {
    const checker = validChecker();
    parameter(checker, "options").default = { nested: new Date() };
    expect(() => defineChecker(checker as never)).toThrow(
      "parameters.options.default must be json",
    );
  });
});
