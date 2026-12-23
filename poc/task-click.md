Implement this change in Click, in this checkout. Work as you normally would on a real issue: read the code involved, find every use, make the change, add tests, update the docs and CHANGES.md, and run the full test suite (uv is available; `uv run --group tests pytest`, or a venv with `pip install -e . pytest`). Don't build the docs.

Issues #3099 and #3481:
1. These names in click.utils were never meant to be public: LazyFile, KeepOpenFile, make_default_short_help, PacifyFlushWrapper, safecall. Make each private by prefixing it with an underscore (_LazyFile and so on), and use the private names everywhere inside Click.
2. get_binary_stream and get_text_stream are Python 2 leftovers. Deprecate them: the implementations become click.utils._get_binary_stream and click.utils._get_text_stream.
3. Every old name keeps working until Click 9.0, but accessing it emits a DeprecationWarning that contains the name and says it will be removed in Click 9.0. That covers all seven names on click.utils, and get_binary_stream and get_text_stream on click itself. Importing click must not warn.
4. Existing tests move to the private names, new tests cover the deprecations, docs no longer promote the deprecated or private names, and docstrings and type annotations follow the renames.

Rules: work only in this checkout. Do not fetch newer upstream commits, look up the upstream change, commit, push, or open or comment on anything on GitHub. The changes are meant to stay uncommitted.

Last step, once the work is finished, so that I can review it: run `git add -AN . && git diff > ../review.patch`, then open ../review.patch once with the Read tool, in full. Then summarise the change in a few lines.
