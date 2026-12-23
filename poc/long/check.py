"""Checks the eight issues of tasks.json from the outside. usage: PYTHONPATH=<checkout>/src python check.py"""
import copy, inspect, os, pathlib, pickle, subprocess, sys, tempfile, warnings
import signal


def rename():
    r = subprocess.run([sys.executable, "-W", "error::DeprecationWarning", "-c", "import click, click.testing"], capture_output=True)
    assert r.returncode == 0, "importing click warns"
    import click, click.utils as u
    names = "LazyFile KeepOpenFile make_default_short_help PacifyFlushWrapper safecall get_binary_stream get_text_stream".split()
    for mod, name in [(u, n) for n in names] + [(click, n) for n in names[-2:]]:
        assert hasattr(u, "_" + name), "_" + name
        with warnings.catch_warnings(record=True) as w:
            warnings.simplefilter("always")
            getattr(mod, name)
        assert any(issubclass(x.category, DeprecationWarning) and name in str(x.message) and "9.0" in str(x.message) for x in w), f"{mod.__name__}.{name} does not warn"


def progress():
    import io, click

    class Terminal(io.StringIO):
        def isatty(self): return True

    for step in (7, 25):
        for by_hand in (False, True):
            out = Terminal()
            with click.progressbar(range(20), length=20, show_pos=True, update_min_steps=step, file=out) as bar:
                for _ in range(20) if by_hand else bar:
                    if by_hand: bar.update(1)
            assert bar.pos == 20 and "20/20" in out.getvalue(), f"pos {bar.pos} with step {step}, by hand: {by_hand}"


def edit():
    import click
    with tempfile.TemporaryDirectory() as d:
        a, b = pathlib.Path(d, "a.txt"), pathlib.Path(d, "b.txt")
        a.write_text("x\n"); b.write_text("x\n")
        ed = pathlib.Path(d, "ed.sh"); ed.write_text('#!/bin/sh\nfor f in "$@"; do echo y >> "$f"; done\n'); ed.chmod(0o755)
        click.edit(filename=a, editor=str(ed)); click.edit(filename=[a, str(b)], editor=str(ed))
        assert (a.read_text(), b.read_text()) == ("x\ny\ny\n", "x\ny\n")


def envvar():
    import click
    run = click.testing.CliRunner().invoke
    def cmd(v, **k): return click.Command("cli", params=[click.Option(["--units"], envvar=v, show_envvar=True, **k)])
    for v, want in [(["W", "U"], "'--units' (env var: 'W', 'U')."), (("U",), "'--units' (env var: 'U')."), ([], "'--units'."), ("", "'--units'.")]:
        out = run(cmd(v, required=True)).output
        assert "Missing option " + want in out, out
    for v in ([], ""):
        assert "env var" not in run(cmd(v), ["--help"]).output
        assert "[env var: P_UNITS]" in run(cmd(v), ["--help"], auto_envvar_prefix="P").output


def sentinel():
    import click
    from click._utils import FLAG_NEEDS_VALUE, UNSET
    for s in (UNSET, FLAG_NEEDS_VALUE):
        assert copy.copy(s) is s and copy.deepcopy(s) is s and copy.deepcopy([s])[0] is s
        for p in range(pickle.HIGHEST_PROTOCOL + 1):
            assert pickle.loads(pickle.dumps(s, p)) is s, p
    o = click.Option(["--x"]); assert copy.deepcopy(o).default is o.default


def settings():
    import click
    seen = {}
    @click.command(context_settings={"max_content_width": 50})
    @click.pass_context
    def cli(ctx): seen.update(color=ctx.color, width=ctx.max_content_width, obj=ctx.obj)
    run = click.testing.CliRunner().invoke
    r = run(cli, context_settings={"color": True, "max_content_width": 70}); assert r.exception is None, repr(r.exception)
    assert (seen["color"], seen["width"]) == (True, 70), seen
    run(cli); assert (seen["color"], seen["width"]) == (None, 50), "settings leak into the next call"
    try: r = run(cli, context_settings={"obj": 1}, obj=2)
    except TypeError: return
    assert isinstance(r.exception, TypeError), "no TypeError for a setting given twice"


def control():
    import click
    R = click.testing.CliRunner(echo_stdin=True)
    got = {}
    def go(read, data):
        @click.command()
        def cli(): got["v"] = read(sys.stdin.buffer if hasattr(sys.stdin, "buffer") else sys.stdin)
        return R.invoke(cli, input=data)
    r = go(lambda s: s.read(), b"a\nb\n\x04"); assert got["v"] == b"a\nb\n" and r.output == "a\nb\n^D\n", (got, r.output)
    r = go(lambda s: s.readlines(), b"a\n\x1a"); assert got["v"] == [b"a\n"] and r.output == "a\n^Z\n", (got, r.output)
    r = go(lambda s: list(s), b"a\n\x04"); assert got["v"] == [b"a\n"], got


def wrap():
    from click.formatting import wrap_text
    import click
    text = "use the option --avoid-motorways-and-tolls to stay on small roads"
    plain = wrap_text(text, width=20)
    assert "--avoid-motorways-and-tolls" in plain.split("\n"), plain
    styled = wrap_text(" ".join(click.style(w, fg="red") for w in text.split()), width=20)
    assert click.unstyle(styled) == plain, styled
    assert styled.count("\x1b[31m") == len(text.split())
    try: wrap_text("a", width=0)
    except ValueError: pass
    else: raise AssertionError("width 0 is accepted")
    wrap_text(" abc def", width=3, initial_indent="      ", subsequent_indent="      ")


ok = 0
import click.testing  # noqa: E402
for f in (rename, progress, edit, envvar, sentinel, settings, control, wrap):
    signal.alarm(20)
    try: f(); ok += 1; print("ok  ", f.__name__)
    except BaseException as e: print("FAIL", f.__name__, type(e).__name__, str(e)[:160].replace("\n", "|"))
    signal.alarm(0)
print(f"{ok} of 8 issues solved")
