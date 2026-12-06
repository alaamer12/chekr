import { describe, expect, it } from "vitest";
import { groupIssues } from "../../src/model/index.js";
import { canonicalIssue } from "./helpers.js";

function occurrences(file, count) {
  return Array.from({ length: count }, (_, index) => ({ file, line: index + 1 }));
}

const explicitIssues = [
  canonicalIssue({
    id: "i4",
    checker: "checker-b",
    rule: "rule-b",
    severity: "error",
    fixStrategy: undefined,
    occurrences: [{ file: "src/b.js", line: 1 }],
  }),
  canonicalIssue({
    id: "i2",
    checker: "checker-a",
    rule: "rule-a",
    severity: "warning",
    fixStrategy: "fix-a",
    occurrences: [{ file: "src/a.js", line: 2 }],
  }),
  canonicalIssue({
    id: "i1",
    checker: "checker-a",
    rule: "rule-a",
    severity: "warning",
    fixStrategy: "fix-a",
    occurrences: [{ file: "src/a.js", line: 1 }],
  }),
  canonicalIssue({
    id: "i3",
    checker: "checker-a",
    rule: "rule-b",
    severity: "info",
    fixStrategy: "fix-b",
    occurrences: [{ file: "src/a.js", line: 3 }],
  }),
];

describe("groupIssues explicit overrides", () => {
  it("groups none one issue at a time", () => {
    expect(groupIssues(explicitIssues, "none")).toMatchInlineSnapshot(`
      [
        {
          "id": "group-8a1f5cdcc81076b1a4712d5c",
          "issueIds": [
            "i1",
          ],
          "kind": "none",
        },
        {
          "id": "group-5adc1fbe51b980a77a4b76d8",
          "issueIds": [
            "i2",
          ],
          "kind": "none",
        },
        {
          "id": "group-ddeb46160b3693f985c7dba4",
          "issueIds": [
            "i3",
          ],
          "kind": "none",
        },
        {
          "id": "group-90bf041704f701e3a4c896db",
          "issueIds": [
            "i4",
          ],
          "kind": "none",
        },
      ]
    `);
  });

  it("groups by rule", () => {
    expect(groupIssues(explicitIssues, { by: "rule" })).toMatchInlineSnapshot(`
      [
        {
          "id": "group-ab3c730763590b9bf595e95e",
          "issueIds": [
            "i1",
            "i2",
          ],
          "kind": "rule",
        },
        {
          "id": "group-91330b5a40768ffc8b3f6735",
          "issueIds": [
            "i3",
            "i4",
          ],
          "kind": "rule",
        },
      ]
    `);
  });

  it("groups by fix strategy", () => {
    expect(groupIssues(explicitIssues, { by: "fixStrategy" })).toMatchInlineSnapshot(`
      [
        {
          "id": "group-b3b2f7c9370fa4489c968b56",
          "issueIds": [
            "i1",
            "i2",
          ],
          "kind": "fixStrategy",
        },
        {
          "id": "group-2d523b65184d15f87c5f25b3",
          "issueIds": [
            "i3",
          ],
          "kind": "fixStrategy",
        },
        {
          "id": "group-15910a2eefc8e1a1eaebc3e1",
          "issueIds": [
            "i4",
          ],
          "kind": "fixStrategy",
        },
      ]
    `);
  });

  it("groups by checker", () => {
    expect(groupIssues(explicitIssues, { by: "checker" })).toMatchInlineSnapshot(`
      [
        {
          "id": "group-91121c4400b03c6a6345ea05",
          "issueIds": [
            "i1",
            "i2",
            "i3",
          ],
          "kind": "checker",
        },
        {
          "id": "group-c6168ed3f4d300185abb92cd",
          "issueIds": [
            "i4",
          ],
          "kind": "checker",
        },
      ]
    `);
  });

  it("groups by severity", () => {
    expect(groupIssues(explicitIssues, { by: "severity" })).toMatchInlineSnapshot(`
      [
        {
          "id": "group-1ddea8687b6537b7422321d5",
          "issueIds": [
            "i4",
          ],
          "kind": "severity",
        },
        {
          "id": "group-03774033b51e0a934449b44e",
          "issueIds": [
            "i3",
          ],
          "kind": "severity",
        },
        {
          "id": "group-8f04f33b8dd2525140763dd9",
          "issueIds": [
            "i1",
            "i2",
          ],
          "kind": "severity",
        },
      ]
    `);
  });

  it("keeps every issue in exactly one explicit group", () => {
    const groupings = [
      "none",
      { by: "rule" },
      { by: "fixStrategy" },
      { by: "checker" },
      { by: "severity" },
    ];
    for (const grouping of groupings) {
      const ids = groupIssues(explicitIssues, grouping).flatMap((group) => group.issueIds);
      expect(ids.sort()).toEqual(["i1", "i2", "i3", "i4"]);
    }
  });

  it.each([
    undefined,
    null,
    "rule",
    {},
    { by: "file" },
    { by: "rule", extra: true },
  ])("rejects invalid grouping %j", (grouping) => {
    expect(() => groupIssues(explicitIssues, grouping)).toThrow(TypeError);
  });
});

describe("groupIssues auto", () => {
  it("matches a deterministic grouping golden", () => {
    const issues = [
      canonicalIssue({
        id: "a",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: occurrences("x.js", 1),
      }),
      canonicalIssue({
        id: "b",
        rule: "rule-b",
        fixStrategy: "fix-a",
        occurrences: occurrences("y.js", 1),
      }),
      canonicalIssue({
        id: "c",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: occurrences("x.js", 2),
      }),
      canonicalIssue({
        id: "d",
        checker: "checker-b",
        rule: "rule-c",
        fixStrategy: "fix-c",
        severity: "error",
        occurrences: occurrences("z.js", 1),
      }),
      canonicalIssue({
        id: "e",
        checker: "checker-b",
        rule: "rule-c",
        fixStrategy: "fix-c",
        severity: "error",
        occurrences: occurrences("z.js", 2),
      }),
      canonicalIssue({
        id: "f",
        checker: "checker-c",
        rule: "rule-d",
        fixStrategy: "fix-d",
        severity: "info",
        occurrences: occurrences("q.js", 1),
      }),
    ];

    expect(groupIssues(issues, "auto")).toMatchInlineSnapshot(`
      [
        {
          "id": "group-b3a938dba7b8f0be5fc18ae0",
          "issueIds": [
            "a",
            "b",
            "c",
          ],
          "kind": "auto",
        },
        {
          "id": "group-7213fb3a6d52ccd9426b4ef3",
          "issueIds": [
            "d",
            "e",
          ],
          "kind": "auto",
        },
        {
          "id": "group-05086428ae088957fbb44a9c",
          "issueIds": [
            "f",
          ],
          "kind": "auto",
        },
      ]
    `);
    expect(groupIssues([...issues].reverse(), "auto")).toEqual(groupIssues(issues, "auto"));
  });

  it("uses lexical tie-breaks for equally strong pairs", () => {
    const issues = [
      canonicalIssue({
        id: "c",
        rule: "rule-c",
        fixStrategy: "fix-c",
        occurrences: [
          { file: "y.js", line: 1 },
          { file: "w.js", line: 1 },
        ],
      }),
      canonicalIssue({
        id: "a",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: [
          { file: "x.js", line: 1 },
          { file: "y.js", line: 1 },
        ],
      }),
      canonicalIssue({
        id: "b",
        rule: "rule-b",
        fixStrategy: "fix-b",
        occurrences: [
          { file: "x.js", line: 1 },
          { file: "z.js", line: 1 },
        ],
      }),
    ];

    const groups = groupIssues(issues, "auto");
    expect(groups.map((group) => group.issueIds)).toEqual([["a", "b"], ["c"]]);
    expect(groupIssues([...issues].reverse(), "auto")).toEqual(groups);
  });

  it("recomputes cluster features after every merge", () => {
    const issues = [
      canonicalIssue({ id: "a", rule: "shared-rule", occurrences: occurrences("x.js", 1) }),
      canonicalIssue({ id: "b", rule: "shared-rule", occurrences: occurrences("y.js", 1) }),
      canonicalIssue({
        id: "c",
        rule: "other-rule",
        occurrences: [...occurrences("x.js", 10), ...occurrences("y.js", 10)],
      }),
    ];

    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([["a", "b", "c"]]);
  });

  it("blocks merges with conflicting severities", () => {
    const issues = [
      canonicalIssue({ id: "error", severity: "error" }),
      canonicalIssue({ id: "warning", severity: "warning" }),
      canonicalIssue({ id: "info", severity: "info" }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["error"],
      ["info"],
      ["warning"],
    ]);
  });

  it("uses occurrence volume when other signals are otherwise below threshold", () => {
    const base = { checker: "checker-a", rule: "rule-a", fixStrategy: "fix-a" };
    const shapedOccurrences = [...occurrences("x.js", 9), ...occurrences("y.js", 1)];
    const equalVolume = [
      canonicalIssue({ ...base, id: "equal-a", occurrences: shapedOccurrences }),
      canonicalIssue({
        ...base,
        id: "equal-b",
        checker: "checker-b",
        rule: "rule-b",
        occurrences: occurrences("x.js", 10),
      }),
    ];
    const unequalVolume = [
      canonicalIssue({ ...base, id: "small", occurrences: shapedOccurrences }),
      canonicalIssue({
        ...base,
        id: "large",
        checker: "checker-b",
        rule: "rule-b",
        occurrences: occurrences("x.js", 100),
      }),
    ];

    expect(groupIssues(equalVolume, "auto").map((group) => group.issueIds)).toEqual([
      ["equal-a", "equal-b"],
    ]);
    expect(groupIssues(unequalVolume, "auto").map((group) => group.issueIds)).toEqual([
      ["large"],
      ["small"],
    ]);
  });

  it("uses occurrence distribution as well as total volume", () => {
    const issues = [
      canonicalIssue({
        id: "concentrated",
        checker: "checker-a",
        rule: "rule-a",
        fixStrategy: "fix",
        occurrences: occurrences("x.js", 10),
      }),
      canonicalIssue({
        id: "distributed",
        checker: "checker-b",
        rule: "rule-b",
        fixStrategy: "fix",
        occurrences: [{ file: "x.js", line: 1 }, ...occurrences("y.js", 9)],
      }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["concentrated"],
      ["distributed"],
    ]);
  });

  it("uses shared explicit identity namespaces across checkers", () => {
    const issues = [
      canonicalIssue({
        id: "namespaced-a",
        checker: "checker-a",
        issueId: "pair:ab",
        rule: "rule-a",
        fixStrategy: "fix",
        occurrences: occurrences("x.js", 1),
      }),
      canonicalIssue({
        id: "namespaced-b",
        checker: "checker-b",
        issueId: "pair:ac",
        rule: "rule-b",
        fixStrategy: "fix",
        occurrences: occurrences("y.js", 1),
      }),
      canonicalIssue({
        id: "unrelated",
        checker: "checker-c",
        issueId: "other:a",
        rule: "rule-c",
        fixStrategy: "fix",
        occurrences: occurrences("z.js", 1),
      }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["namespaced-a", "namespaced-b"],
      ["unrelated"],
    ]);
  });

  it("returns no groups for no issues", () => {
    expect(groupIssues([], "auto")).toEqual([]);
    expect(groupIssues([], "none")).toEqual([]);
  });
});
