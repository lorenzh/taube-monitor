"""Run the original archive with the minimum Node and a real PTY or ConPTY."""
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import threading

WINDOWS = os.name == "nt"
ROOT = Path(__file__).resolve().parents[2]


def evidence(message):
    print(message, flush=True)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf8") as summary:
            print(f"- {message}", file=summary)


def terminal(command, env, expected, columns=120):
    """Wait for a usable frame before typing q. A crash or timeout fails the job."""
    print("Checking", command, expected, flush=True)
    if WINDOWS:
        from winpty import PtyProcess
        from winpty.enums import Backend

        child = PtyProcess.spawn(command, env=env, dimensions=(32, columns),
                                 backend=Backend.ConPTY)
        read = lambda: child.read(8192)
        quit_monitor = lambda: child.write("q")
        kill = lambda: child.terminate(force=True)
    else:
        import pty
        import termios

        master, slave = pty.openpty()
        termios.tcsetwinsize(slave, (32, columns))
        child = subprocess.Popen(command, env=env, stdin=slave, stdout=slave, stderr=slave)
        os.close(slave)
        read = lambda: os.read(master, 8192).decode("utf8", "replace")
        quit_monitor = lambda: os.write(master, b"q")
        kill = child.kill

    deadline = threading.Timer(60, kill)
    deadline.start()
    output = ""
    try:
        while expected not in output:
            chunk = read()
            if not chunk:
                raise RuntimeError("Terminal closed before a usable frame")
            output += chunk
        assert child.isalive() if WINDOWS else child.poll() is None
        at = output.index(expected)
        print("Observed terminal excerpt", json.dumps(output[max(0, at-100):at+100]), flush=True)
        quit_monitor()
        # Drain the terminal so a redraw cannot block shutdown.
        try:
            while read():
                pass
        except (EOFError, OSError):
            pass
        child.wait()
        code = child.exitstatus if WINDOWS else child.returncode
        assert code == 0, code
        evidence(f"{'ConPTY' if WINDOWS else 'PTY'} {columns}x32 observed "
                 f"`{expected}` in a live frame, sent `q`, exit {code}")
    except Exception:
        print(output[-4000:])
        kill()
        raise
    finally:
        deadline.cancel()
        if WINDOWS:
            child.close()
        else:
            os.close(master)


def main():
    assert platform.system() == os.environ["RUNNER_OS"]
    directory = Path(os.environ["RUNNER_TEMP"]) / "consumer"
    os.chdir(directory)
    version = os.environ["EXPECTED_VERSION"]
    dependency = os.environ["DEPENDENCY"]
    assert os.environ["INTEGRITY"] and os.environ["EXPECTED_HEAD"]
    node = Path(shutil.which("node"))
    npm = shutil.which("npm.cmd" if WINDOWS else "npm")
    npx = node.parent / "node_modules/npm/bin/npx-cli.js" if WINDOWS else Path(shutil.which("npx")).resolve()
    # Keep runner command files and credentials out of the installed CLI.
    keys = {"PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP",
            "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LANG", "TERM"}
    env = {k: v for k, v in os.environ.items() if k.upper() in keys}
    env.update(npm_config_ignore_scripts="true", LOSOFT_TAUBE_HOME=str(directory / "home"))
    env["PATH"] = os.pathsep.join(part for part in env["PATH"].split(os.pathsep)
                                  if not shutil.which("bun", path=part))
    assert not shutil.which("bun", path=env["PATH"])

    def run(*argv):
        return subprocess.check_output(argv, env=env, encoding="utf8", timeout=120).strip()

    runtime = run(node, "--version")
    assert runtime == "v22.13.0"
    archive = "taube-monitor.tgz"
    head = os.environ["EXPECTED_HEAD"]
    integrity = os.environ["INTEGRITY"]
    assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, encoding="utf8").strip() == head
    verified = subprocess.check_output(
        [node, ROOT / ".github/scripts/verify-archive.mjs", archive, version, dependency],
        env=dict(env, EXPECTED_HEAD=head, INTEGRITY=integrity), encoding="utf8", timeout=60)
    assert verified.strip() == integrity
    evidence(f"{platform.system()} Node {runtime} verified `{os.environ['ARCHIVE_NAME']}` "
             f"at `{head}` ({version}) with `{integrity}`")
    run(npm, "install", "--prefix", "installed", "--ignore-scripts", "--no-audit", "--no-fund", "./" + archive)
    modules = directory / "installed/node_modules"
    cli = modules / "@losoft/taube-monitor/dist/cli.js"
    binary = modules / ".bin" / ("taube-monitor.cmd" if WINDOWS else "taube-monitor")
    assert run(node, cli, "--version") == run(binary, "--version") == version
    assert json.loads(run(binary, "report", "--json", ROOT / "examples/watch.ndjson"))["total"] == 3
    result = subprocess.run([node, cli, "--demo"], env=env, capture_output=True, text=True, timeout=10)
    assert result.returncode == 1 and result.stderr.strip() == "Monitor requires a terminal on stdin and stdout."
    evidence("Installed bin and bundle versions match, JSON report total 3, non-TTY demo rejected")
    taube = modules / "@losoft/taube"
    package = json.loads((taube / "package.json").read_text(encoding="utf8"))
    if dependency != "next":
        assert dependency == "~" + package["version"]
    entry = taube / package["bin"]["taube"]
    assert entry.suffix == ".js" and run(node, entry, "--version") == package["version"]
    print("Installed Taube", package["version"], package["engines"], package["exports"], entry)
    terminal([str(node), str(cli), "--demo"], env, "review-parser")
    terminal([str(node), str(npx), "--yes", "--package=./"+archive, "--", "taube-monitor", "--demo"],
             env, "review-parser")
    # Start an actual watch in an isolated empty home with only the dependency shim.
    watch_env = dict(env, PATH=os.pathsep.join(map(str, [modules / ".bin", node.parent])))
    if WINDOWS:
        opaque = directory / "unsupported"
        opaque.mkdir()
        (opaque / "taube.cmd").write_text("@exit /b 9\n")
        watch_env["PATH"] = str(opaque) + os.pathsep + watch_env["PATH"]
    terminal([str(node), str(cli)], watch_env, "Live · all dispatchers")
    external(directory, watch_env, node, cli, npm, env)


def external(directory, env, node, cli, npm, install_env):
    # Generate a real npm .cmd on Windows. The dependency shim stays first.
    fixture = directory / "external cli"
    fixture.mkdir()
    (fixture / "package.json").write_text(json.dumps({
        "name": "external-fixture", "version": "1.0.0", "bin": {"taube": "capture.cjs"}
    }))
    (fixture / "capture.cjs").write_text("""#!/usr/bin/env node
const args=process.argv.slice(2);
if (args[0]==="--version") console.log("0.5.0");
else if (args[0]==="sessions" && args[1]==="watch") {
  require("node:fs").writeFileSync("captured.json",JSON.stringify(args));
  console.log(JSON.stringify({type:"snapshot",sessions:[{id:"synthetic",target:"codex",acpSessionId:"ext-ok",status:"running"}]}));
  setInterval(()=>{},1000);
}
""", encoding="utf8")
    subprocess.run([npm, "install", "--prefix", "extra", "--install-links", "--ignore-scripts",
                    "--no-audit", "--no-fund", "./external cli"], env=install_env, check=True, timeout=60)
    bin_dir = directory / "extra/node_modules/.bin"
    env["PATH"] += os.pathsep + str(bin_dir)
    if WINDOWS:
        assert (bin_dir / "taube.cmd").is_file()
        env["Path"] = env.pop("PATH")
        env["PATHEXT"] = ".CMD;.EXE"
        # Put a native executable beside the shim so reversing PATHEXT
        # exercises both forms. Node receives "sessions" as its script.
        shutil.copyfile(node, bin_dir / "taube.exe")
        Path("sessions").write_text((fixture / "capture.cjs").read_text()
                                    .replace("process.argv.slice(2)", '[require("node:path").basename(process.argv[1]), ...process.argv.slice(2)]')
                                    .replace("ext-ok", "exe-ok"))
    literal = 'alpha "quoted" & | ^ %PATH% ! (test) < >'
    # Pass the dispatcher via Node's argv API to avoid a second layer of
    # quoting in the PTY driver. The installed monitor starts the real shim.
    env["LITERAL"] = literal
    (directory / "launch.cjs").write_text("""
const cli=process.argv[2];
process.argv=[process.execPath,cli,"--dispatcher",process.env.LITERAL];
import(require("node:url").pathToFileURL(cli));
""")
    terminal([str(node), "launch.cjs", str(cli)], env, "ext-ok")
    assert json.loads(Path("captured.json").read_text()) == ["sessions", "watch", "--dispatcher", literal]
    if WINDOWS:
        evidence("npm taube.cmd selected ahead of .exe, exact literal dispatcher arguments verified")
        # The copied node.exe answers --version as Node. Use an isolated
        # default home so the Taube custom-home probe doesn't reject it.
        env["USERPROFILE"] = str(directory / "profile")
        del env["LOSOFT_TAUBE_HOME"]
        env["PATHEXT"] = ".EXE;.CMD"
        Path("captured.json").unlink()
        terminal([str(node), "launch.cjs", str(cli)], env, "exe-ok")
        assert json.loads(Path("captured.json").read_text()) == ["sessions", "watch", "--dispatcher", literal]
        evidence("Reversed PATHEXT selected taube.exe and preserved literal arguments")


if __name__ == "__main__":
    main()
