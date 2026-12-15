import { describe, expect, it } from "vitest";
import { groupIssues } from "../../../src/model/index.ts";
import type { GroupingConfig } from "../../../src/types/index.ts";
import { canonicalIssue } from "../../support/model.ts";

function occurrences(file: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({ file, line: index + 1 }));
}

const explicitIssues = [
  canonicalIssue({
    id: "issue-i4",
    checker: "checker-b",
    rule: "rule-b",
    severity: "error",
    fixStrategy: undefined,
    occurrences: [{ file: "src/b.js", line: 1 }],
  }),
  canonicalIssue({
    id: "issue-i2",
    checker: "checker-a",
    rule: "rule-a",
    severity: "warning",
    fixStrategy: "fix-a",
    occurrences: [{ file: "src/a.js", line: 2 }],
  }),
  canonicalIssue({
    id: "issue-i1",
    checker: "checker-a",
    rule: "rule-a",
    severity: "warning",
    fixStrategy: "fix-a",
    occurrences: [{ file: "src/a.js", line: 1 }],
  }),
  canonicalIssue({
    id: "issue-i3",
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
          "id": "group-4d8f8eac454f5b2572c8d5c5",
          "issueIds": [
            "issue-i1",
          ],
          "kind": "none",
        },
        {
          "id": "group-5baf085cabc07db13d2d7a21",
          "issueIds": [
            "issue-i2",
          ],
          "kind": "none",
        },
        {
          "id": "group-0e3c28edcd49f4834222ce39",
          "issueIds": [
            "issue-i3",
          ],
          "kind": "none",
        },
        {
          "id": "group-b8309be494f444d6559ef098",
          "issueIds": [
            "issue-i4",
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
          "id": "group-9439604a4fd0d113538a55b4",
          "issueIds": [
            "issue-i1",
            "issue-i2",
          ],
          "kind": "rule",
        },
        {
          "id": "group-77a66866e18ea4d68a8206b0",
          "issueIds": [
            "issue-i3",
            "issue-i4",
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
          "id": "group-83c64b981f7f8f98e7dfc95c",
          "issueIds": [
            "issue-i1",
            "issue-i2",
          ],
          "kind": "fixStrategy",
        },
        {
          "id": "group-3e36cad9eddb300128295017",
          "issueIds": [
            "issue-i3",
          ],
          "kind": "fixStrategy",
        },
        {
          "id": "group-842160e6359065ec2315a8d9",
          "issueIds": [
            "issue-i4",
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
          "id": "group-8825eab1ec353ec7b4e6ad16",
          "issueIds": [
            "issue-i1",
            "issue-i2",
            "issue-i3",
          ],
          "kind": "checker",
        },
        {
          "id": "group-3a5bbd692d4642a376326bf0",
          "issueIds": [
            "issue-i4",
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
          "id": "group-6cecd5b4e1bb81092a782af3",
          "issueIds": [
            "issue-i4",
          ],
          "kind": "severity",
        },
        {
          "id": "group-e992b7b3f2f19644676b66d3",
          "issueIds": [
            "issue-i3",
          ],
          "kind": "severity",
        },
        {
          "id": "group-3e70a132d56483600a493eb7",
          "issueIds": [
            "issue-i1",
            "issue-i2",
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
    ] as const;
    for (const grouping of groupings) {
      const ids = groupIssues(explicitIssues, grouping).flatMap((group) => group.issueIds);
      expect(ids.sort()).toEqual(["issue-i1", "issue-i2", "issue-i3", "issue-i4"]);
    }
  });

  it.each([undefined, null, "rule", {}, { by: "file" }, { by: "rule", extra: true }])(
    "rejects invalid grouping %j",
    (grouping) => {
      expect(() => groupIssues(explicitIssues, grouping as GroupingConfig)).toThrow(TypeError);
    },
  );
});

describe("groupIssues auto", () => {
  it("matches a deterministic grouping golden", () => {
    const issues = [
      canonicalIssue({
        id: "issue-a",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: occurrences("x.js", 1),
      }),
      canonicalIssue({
        id: "issue-b",
        rule: "rule-b",
        fixStrategy: "fix-a",
        occurrences: occurrences("y.js", 1),
      }),
      canonicalIssue({
        id: "issue-c",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: occurrences("x.js", 2),
      }),
      canonicalIssue({
        id: "issue-d",
        checker: "checker-b",
        rule: "rule-c",
        fixStrategy: "fix-c",
        severity: "error",
        occurrences: occurrences("z.js", 1),
      }),
      canonicalIssue({
        id: "issue-e",
        checker: "checker-b",
        rule: "rule-c",
        fixStrategy: "fix-c",
        severity: "error",
        occurrences: occurrences("z.js", 2),
      }),
      canonicalIssue({
        id: "issue-f",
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
          "id": "group-f811f046e6421c5558ec19a2",
          "issueIds": [
            "issue-a",
            "issue-b",
            "issue-c",
          ],
          "kind": "auto",
        },
        {
          "id": "group-9f283986bdcf720759d3adc9",
          "issueIds": [
            "issue-d",
            "issue-e",
          ],
          "kind": "auto",
        },
        {
          "id": "group-3d259c2acc302234d3295a17",
          "issueIds": [
            "issue-f",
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
        id: "issue-c",
        rule: "rule-c",
        fixStrategy: "fix-c",
        occurrences: [
          { file: "y.js", line: 1 },
          { file: "w.js", line: 1 },
        ],
      }),
      canonicalIssue({
        id: "issue-a",
        rule: "rule-a",
        fixStrategy: "fix-a",
        occurrences: [
          { file: "x.js", line: 1 },
          { file: "y.js", line: 1 },
        ],
      }),
      canonicalIssue({
        id: "issue-b",
        rule: "rule-b",
        fixStrategy: "fix-b",
        occurrences: [
          { file: "x.js", line: 1 },
          { file: "z.js", line: 1 },
        ],
      }),
    ];

    const groups = groupIssues(issues, "auto");
    expect(groups.map((group) => group.issueIds)).toEqual([["issue-a", "issue-b"], ["issue-c"]]);
    expect(groupIssues([...issues].reverse(), "auto")).toEqual(groups);
  });

  it("recomputes cluster features after every merge", () => {
    const issues = [
      canonicalIssue({ id: "issue-a", rule: "shared-rule", occurrences: occurrences("x.js", 1) }),
      canonicalIssue({ id: "issue-b", rule: "shared-rule", occurrences: occurrences("y.js", 1) }),
      canonicalIssue({
        id: "issue-c",
        rule: "other-rule",
        occurrences: [...occurrences("x.js", 10), ...occurrences("y.js", 10)],
      }),
    ];

    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-a", "issue-b", "issue-c"],
    ]);
  });

  it("blocks merges with conflicting severities", () => {
    const issues = [
      canonicalIssue({ id: "issue-error", severity: "error" }),
      canonicalIssue({ id: "issue-warning", severity: "warning" }),
      canonicalIssue({ id: "issue-info", severity: "info" }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-error"],
      ["issue-info"],
      ["issue-warning"],
    ]);
  });

  it("uses occurrence volume when other signals are otherwise below threshold", () => {
    const base = { checker: "checker-a", rule: "rule-a", fixStrategy: "fix-a" };
    const shapedOccurrences = [...occurrences("x.js", 9), ...occurrences("y.js", 1)];
    const equalVolume = [
      canonicalIssue({ ...base, id: "issue-equal-a", occurrences: shapedOccurrences }),
      canonicalIssue({
        ...base,
        id: "issue-equal-b",
        checker: "checker-b",
        rule: "rule-b",
        occurrences: occurrences("x.js", 10),
      }),
    ];
    const unequalVolume = [
      canonicalIssue({ ...base, id: "issue-small", occurrences: shapedOccurrences }),
      canonicalIssue({
        ...base,
        id: "issue-large",
        checker: "checker-b",
        rule: "rule-b",
        occurrences: occurrences("x.js", 100),
      }),
    ];

    expect(groupIssues(equalVolume, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-equal-a", "issue-equal-b"],
    ]);
    expect(groupIssues(unequalVolume, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-large"],
      ["issue-small"],
    ]);
  });

  it("uses occurrence distribution as well as total volume", () => {
    const issues = [
      canonicalIssue({
        id: "issue-concentrated",
        checker: "checker-a",
        rule: "rule-a",
        fixStrategy: "fix",
        occurrences: occurrences("x.js", 10),
      }),
      canonicalIssue({
        id: "issue-distributed",
        checker: "checker-b",
        rule: "rule-b",
        fixStrategy: "fix",
        occurrences: [{ file: "x.js", line: 1 }, ...occurrences("y.js", 9)],
      }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-concentrated"],
      ["issue-distributed"],
    ]);
  });

  it("uses shared explicit identity namespaces across checkers", () => {
    const issues = [
      canonicalIssue({
        id: "issue-namespaced-a",
        checker: "checker-a",
        issueId: "pair:ab",
        rule: "rule-a",
        fixStrategy: "fix",
        occurrences: occurrences("x.js", 1),
      }),
      canonicalIssue({
        id: "issue-namespaced-b",
        checker: "checker-b",
        issueId: "pair:ac",
        rule: "rule-b",
        fixStrategy: "fix",
        occurrences: occurrences("y.js", 1),
      }),
      canonicalIssue({
        id: "issue-unrelated",
        checker: "checker-c",
        issueId: "other:a",
        rule: "rule-c",
        fixStrategy: "fix",
        occurrences: occurrences("z.js", 1),
      }),
    ];
    expect(groupIssues(issues, "auto").map((group) => group.issueIds)).toEqual([
      ["issue-namespaced-a", "issue-namespaced-b"],
      ["issue-unrelated"],
    ]);
  });

  it("returns no groups for no issues", () => {
    expect(groupIssues([], "auto")).toEqual([]);
    expect(groupIssues([], "none")).toEqual([]);
  });
});
