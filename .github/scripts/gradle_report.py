#!/usr/bin/env python3
"""CI helper for the Android workflow. Standard library only; never prints environment variables or secrets.

  gradle_report.py failure <gradle.log> <phase>   classify a failed Gradle run and print a Markdown summary
  gradle_report.py tests   <android-dir> [--expect ClassName ...]
                                                  read the JUnit XML results and fail unless every test really ran

<phase> is what the failed step was doing: "tests" (testDebugUnitTest), "debug" (assembleDebug), "release" (assembleRelease).
The classification answers: Kotlin compilation, Kotlin test assertion, Gradle dependency, APK compilation or APK packaging?
Exit status of "failure" is always 0 (the failing step already carries the failing exit code); "tests" exits 1 on any problem.
"""
from __future__ import annotations

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
TASK_FAILED = re.compile(r"Execution failed for task '([^']+)'")
TASK_FAILED_LINE = re.compile(r"^> Task (\S+) FAILED", re.M)
KOTLIN_ERROR = re.compile(r"^e: (?:file://)?(\S+?):(\d+):(\d+)\s+(.*)$", re.M)
JAVAC_ERROR = re.compile(r"^(\S+\.java):(\d+): error: (.*)$", re.M)
TEST_FAILED = re.compile(r"^(\S+) > (.+?) FAILED$", re.M)
WENT_WRONG = re.compile(r"\* What went wrong:\n(.*?)(?:\n\* Try:|\n\* Exception is:|\Z)", re.S)
DEPENDENCY = re.compile(
    r"Could not resolve|Could not GET|Could not HEAD|Could not download|Failed to resolve|Unable to resolve dependency|"
    r"Could not find (?:[\w.-]+:)|Connection (?:timed out|reset)|Read timed out|Received status code (?:4|5)\d\d|"
    r"Dependency requires at least JVM|requires libraries and applications that depend on it to compile against",
    re.I,
)


def read(path: str) -> str:
    return ANSI.sub("", Path(path).read_text(encoding="utf-8", errors="replace"))


def category(task: str | None, went_wrong: str, text: str, phase: str) -> tuple[str, str]:
    """(label, one-line meaning). Dependency problems are judged from Gradle's own "What went wrong" text, not from stray log lines."""
    t = (task or "").lower()
    if "checkaarmetadata" in t or "checkduplicateclasses" in t or (DEPENDENCY.search(went_wrong) and "unittest" not in t and "compile" not in t):
        return "GRADLE DEPENDENCY FAILURE", "a library could not be resolved/downloaded, or a library needs a newer compileSdk/AGP/Kotlin than the project uses"
    if "kotlin" in t and "compile" in t:
        label = "KOTLIN COMPILATION FAILURE" if phase == "tests" else "APK COMPILATION FAILURE (Kotlin)"
        return label, "the Kotlin compiler rejected main or test sources"
    if "javawithjavac" in t:
        label = "KOTLIN COMPILATION FAILURE (Java part)" if phase == "tests" else "APK COMPILATION FAILURE (Java)"
        return label, "javac rejected a source file"
    if "unittest" in t:
        if "There were failing tests" in text or TEST_FAILED.search(text):
            return "KOTLIN TEST ASSERTION FAILURE", "a unit test ran and its assertion/exception failed"
        return "KOTLIN TEST RUNTIME ERROR", "the test task failed without a failing assertion (no tests found, JVM crash, class loading, test setup)"
    if re.search(r"(package|dex|mergeext|mergedebug|mergerelease|mergejava|mergenative|processdebug|processrelease|validatesigning|"
                 r"packageresources|aapt|lintvital|minify|r8|compress|strip|signing|createdebugapk|assemble)", t) or phase in ("debug", "release"):
        return "APK PACKAGING FAILURE", "resources/manifest merge, dexing, signing or packaging failed after compilation"
    return "UNCLASSIFIED GRADLE FAILURE", "see the first error below and the uploaded log"


def failure(log_path: str, phase: str) -> int:
    text = read(log_path)
    tasks = TASK_FAILED.findall(text) or TASK_FAILED_LINE.findall(text)
    task = tasks[0] if tasks else None
    ww = WENT_WRONG.search(text)
    label, meaning = category(task, ww.group(1) if ww else "", text, phase)
    out = [f"### Failure: {label}", f"*Meaning:* {meaning}.", ""]
    if task:
        out.append(f"*First failed Gradle task:* `{task}`")
    if ww:
        out += ["", "**What went wrong (Gradle):**", "```", ww.group(1).strip()[:1500], "```"]

    ke = KOTLIN_ERROR.findall(text)
    if ke:
        out += ["", f"**First Kotlin compiler errors ({len(ke)} total):**", "```"]
        out += [f"{Path(f).name}:{ln}:{col}  {msg}"[:300] for f, ln, col, msg in ke[:8]]
        out.append("```")
    je = JAVAC_ERROR.findall(text)
    if je:
        out += ["", "**First javac errors:**", "```"] + [f"{Path(f).name}:{ln}  {msg}"[:300] for f, ln, msg in je[:8]] + ["```"]

    tf = list(TEST_FAILED.finditer(text))
    if tf:
        out += ["", f"**Failing tests ({len(tf)}):**", "```"]
        for m in tf[:10]:
            block = text[m.end():m.end() + 900].splitlines()[:6]
            out.append(f"{m.group(1)} > {m.group(2)}")
            out += ["    " + line.strip() for line in block if line.strip()][:4]
        out.append("```")

    dep = [l.strip() for l in text.splitlines() if DEPENDENCY.search(l)][:5]
    if dep and "DEPENDENCY" in label:
        out += ["", "**Dependency lines:**", "```"] + [d[:300] for d in dep] + ["```"]

    print("\n".join(out))
    # One-line annotation (no secrets are ever in a Gradle log; Actions also masks secrets in console output).
    first = (ke and f"{Path(ke[0][0]).name}:{ke[0][1]} {ke[0][3]}") or (tf and f"{tf[0].group(1)} > {tf[0].group(2)}") or (ww and ww.group(1).strip().splitlines()[0]) or "see log"
    print(f"::error title={label}::{first}"[:500], file=sys.stderr)
    return 0


def tests(android_dir: str, expected: list[str]) -> int:
    root = Path(android_dir)
    files = sorted(root.glob("**/build/test-results/testDebugUnitTest/*.xml"))
    if not files:
        print("### Kotlin unit tests\n**No JUnit result files were produced - the tests did not run.**")
        return 1
    total = fail = err = skip = 0
    classes: dict[str, tuple[int, int]] = {}
    problems: list[str] = []
    for f in files:
        suite = ET.parse(f).getroot()
        name = suite.get("name", f.stem)
        n, fl, er, sk = (int(suite.get(k, "0")) for k in ("tests", "failures", "errors", "skipped"))
        total += n; fail += fl; err += er; skip += sk
        classes[name] = (n, fl + er)
        for case in suite.iter("testcase"):
            for kind in ("failure", "error"):
                el = case.find(kind)
                if el is not None:
                    msg = (el.get("message") or (el.text or "")).strip().splitlines()
                    problems.append(f"{name}.{case.get('name')}: {msg[0][:200] if msg else kind}")
            if case.find("skipped") is not None:
                problems.append(f"{name}.{case.get('name')}: SKIPPED")
    print("### Kotlin unit tests")
    print(f"**{total} tests, {fail} failures, {err} errors, {skip} skipped** in {len(classes)} classes\n")
    print("| class | tests | failed |\n|---|---|---|")
    for c, (n, bad) in sorted(classes.items()):
        print(f"| `{c.rsplit('.', 1)[-1]}` | {n} | {bad} |")
    short = {c.rsplit(".", 1)[-1] for c in classes}
    missing = [e for e in expected if e not in short]
    ok = total > 0 and fail == 0 and err == 0 and skip == 0 and not missing
    if missing:
        print(f"\n**Expected test classes that did not run:** {', '.join(missing)}")
    for p in problems[:15]:
        print(f"- {p}")
    return 0 if ok else 1


def main(argv: list[str]) -> int:
    if len(argv) >= 4 and argv[1] == "failure":
        return failure(argv[2], argv[3])
    if len(argv) >= 3 and argv[1] == "tests":
        exp = argv[argv.index("--expect") + 1:] if "--expect" in argv else []
        return tests(argv[2], exp)
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
