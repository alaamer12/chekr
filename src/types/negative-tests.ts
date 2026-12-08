/**
 * Compile-time negative tests (`@ts-expect-error`) verifying that TypeScript 7
 * rejects raw primitives where Tier 1 refinements or Tier 2 brands are required,
 * rejects swapped brand arguments, and rejects invalid closed-set literals.
 *
 * Included in `tsconfig.typecheck.json` — fails `tsgo --noEmit` if any expected
 * error stops being an error.
 */
import type {
  CheckerName,
  FileSnapshot,
  IsolationMode,
  LineNumber,
  LowercaseString,
  NonEmptyString,
  PositiveIntNumber,
  RootCheckerName,
  TargetMode,
  TargetName,
  WorkerCount,
} from "./index.ts";

declare function acceptLowercase(value: LowercaseString): void;
declare function acceptNonEmpty(value: NonEmptyString): void;
declare function acceptPositive(value: PositiveIntNumber): void;
declare function acceptCheckerAndTarget(checker: CheckerName, target: TargetName): void;
declare function acceptRootChecker(root: RootCheckerName): void;
declare function acceptTargetMode(mode: TargetMode): void;
declare function acceptIsolation(mode: IsolationMode): void;
declare function acceptWorkers(workers: WorkerCount): void;
declare function acceptLine(line: LineNumber): void;

// 1. Tier 1 Rung 1 built-in state rejects wrong case & raw string
acceptLowercase("my-checker");
// @ts-expect-error — uppercase literal rejected by Lowercase<string>
acceptLowercase("My-Checker");
declare const rawStr: string;
// @ts-expect-error — general string is not provably lowercase
acceptLowercase(rawStr);

// 2. Tier 1 branded refinements reject raw primitives
// @ts-expect-error — raw string is not NonEmptyString
acceptNonEmpty("hello");
// @ts-expect-error — raw number is not PositiveIntNumber
acceptPositive(5);

// 3. Tier 2 closed sets reject typos
acceptTargetMode("changed");
// @ts-expect-error — typo rejected by closed set
acceptTargetMode("changd");
acceptIsolation("worker");
// @ts-expect-error — invalid isolation mode rejected
acceptIsolation("thread");

// 4. Tier 2 nominal brands prevent swapping arguments of the same underlying raw type
declare const myChecker: CheckerName;
declare const myTarget: TargetName;
declare const myRoot: RootCheckerName;
acceptCheckerAndTarget(myChecker, myTarget);
// @ts-expect-error — swapped TargetName and CheckerName rejected at compile time
acceptCheckerAndTarget(myTarget, myChecker);
// Up is free: RootCheckerName flows freely into CheckerName
acceptCheckerAndTarget(myRoot, myTarget);
// Down is checked: CheckerName cannot enter RootCheckerName without creation point
// @ts-expect-error — CheckerName may contain "/" and is not RootCheckerName
acceptRootChecker(myChecker);

// 5. Tier 2 metric brands prevent swapping LineNumber and WorkerCount
declare const line: LineNumber;
declare const workers: WorkerCount;
acceptWorkers(workers);
acceptLine(line);
// @ts-expect-error — LineNumber is not assignable to WorkerCount
acceptWorkers(line);
// @ts-expect-error — WorkerCount is not assignable to LineNumber
acceptLine(workers);

// 6. Tier 3 tagged union FileSnapshot enforces status/text correlation
export function readPresentText(snapshot: FileSnapshot): string {
  if (snapshot.status === "present") {
    return snapshot.text;
  }
  // @ts-expect-error — deleted/unreadable snapshot text is strictly null, never string
  const impossible: string = snapshot.text;
  return impossible;
}
