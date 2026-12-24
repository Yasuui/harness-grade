import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkFile, ground, splitCommands } from "../src/refs.ts";
import { repo } from "./helpers.ts";

const FILES = {
  "package.json": JSON.stringify({ scripts: { test: "x", "lint:fix": "x" } }),
  "packages/core/package.json": JSON.stringify({ scripts: { bench: "x" } }),
  "packages/core/src/server/app.ts": "", "src/index.ts": "", "docs/guide.md": "", "app/[slug]/page.tsx": "", "scripts/release.sh": "",
  Makefile: "build: deps\n\tgo build\nVERSION := 1\n.PHONY: build\n", justfile: "fmt *args='':\n  x\nalias f := fmt\n", ".gitignore": "/reports/\n*.log\n",
};

async function check(text: string, extra: Record<string, string> = {}, at = "AGENTS.md") {
  const snapshot = await repo({ ...FILES, ...extra, [at]: text });
  const { paths, commands } = checkFile(at, text, ground(snapshot));
  return Object.fromEntries([...paths, ...commands].map((r) => [r.text, r.status]));
}

describe("paths", () => {
  const cases: [string, string, string, string][] = [
    ["a file that exists", "See `src/index.ts`.", "src/index.ts", "ok"],
    ["a file that is gone", "See `src/old.ts`.", "src/old.ts", "suspect"],
    ["a file that moved", "See `src/guide.md`.", "src/guide.md", "broken"],
    ["a symbol in a file", "See `src/index.ts:createApp`.", "src/index.ts", "ok"],
    ["a broken link", "[guide](docs/gone.md)", "docs/gone.md", "broken"],
    ["a link with an anchor", "[guide](docs/guide.md#top)", "docs/guide.md", "ok"],
    ["a path with no extension", "See `src/index`.", "src/index", "ok"],
    ["a path from inside a package", "See `server/app.ts`.", "server/app.ts", "ok"],
    ["a dynamic route", "See `app/[slug]/page.tsx`.", "app/[slug]/page.tsx", "ok"],
    ["a line number", "See `src/old.ts:12`.", "src/old.ts", "suspect"],
    ["a file to create", "Create `src/widget.ts` first.", "src/widget.ts", "unchecked"],
    ["a dead link to a name used elsewhere", "[a](src/app.ts)", "src/app.ts", "broken"],
    ["a placeholder", "Copy `src/path/to/file.ts`.", "src/path/to/file.ts", "unchecked"],
    ["a shouted placeholder", "Copy `src/YOUR_NAME.ts`.", "src/YOUR_NAME.ts", "unchecked"],
    ["snake case, which is not a placeholder", "See `src/flow_engine.py`.", "src/flow_engine.py", "suspect"],
    ["an ignored folder", "Reports go to `docs/reports/a.html`.", "docs/reports/a.html", "unchecked"],
    ["a folder that is not here", "Branch from `origin/main`.", "origin/main", "unchecked"],
    ["a path in a named repository", "Update `Acme/secrets`: `src/keys.ts`.", "src/keys.ts", "unchecked"],
    ["a path in some other repository", "It is in the charts repo, see `docs/deploy.md`.", "docs/deploy.md", "unchecked"],
    ["another project's file", "This ports Prettier's `src/main/core.js`.", "src/main/core.js", "unchecked"],
    ["two bare names", "`docs/engine` is a module.", "docs/engine", "unchecked"],
    ["a personal settings file", "Put it in `docs/.claude/settings.local.json`.", "docs/.claude/settings.local.json", "unchecked"],
    ["an owner named just before", "Documented in widgets-enterprise `src/cloud.ts`.", "src/cloud.ts", "unchecked"],
  ];
  for (const [name, text, key, status] of cases) it(name, async () => assert.equal((await check(text))[key], status));

  it("says where a moved file went", async () => {
    const snapshot = await repo({ ...FILES, "AGENTS.md": "See `src/guide.md`." });
    assert.equal(checkFile("AGENTS.md", "See `src/guide.md`.", ground(snapshot)).paths[0]?.now, "docs/guide.md");
  });
  it("does not guess where a folder with a common name went", async () => {
    assert.equal((await check("Specs are in `src/ui/specs/`.", { "e2e/specs/a.ts": "" }))["src/ui/specs/"], "suspect");
  });
  it("uses the table header to tell whose files a row lists", async () => {
    const table = "| Change | Update in `Acme/secrets` |\n| --- | --- |\n| routes | `src/api.ts` |\n";
    assert.equal((await check(table))["src/api.ts"], "unchecked");
  });
  it("does not look inside a submodule", async () => {
    assert.equal((await check("See `vendor-lib/src/a.c`.", { "vendor-lib": "" }))["vendor-lib/src/a.c"], "unchecked");
  });
  it("skips URLs, globs, scopes and home paths", async () => {
    assert.deepEqual(await check("`https://a.b/c` `src/**/*.ts` `@acme/ui` `~/x/y` `actions/checkout` `<dir>/x.ts`"), {});
  });
});

describe("commands", () => {
  const cases: [string, string, string][] = [
    ["npm test", "npm test", "ok"],
    ["npm run lint:fix", "npm run lint:fix", "ok"],
    ["npm run typecheck", "npm run typecheck", "broken"],
    ["npm run --if-present typecheck", "npm run --if-present typecheck", "unchecked"],
    ["npm run typecheck --if-present", "npm run typecheck --if-present", "unchecked"],
    ["npm run --if-present lint:fix", "npm run --if-present lint:fix", "ok"],
    ["pnpm --filter core run bench", "pnpm --filter core run bench", "ok"],
    ["pnpm install", "pnpm install", "unchecked"],
    ["pnpm vitest run", "pnpm vitest run", "unchecked"],
    ["make build", "make build", "ok"],
    ["make deploy", "make deploy", "broken"],
    ["just fmt --all", "just fmt --all", "ok"],
    ["just f x", "just f x", "ok"],
    ["bash scripts/release.sh", "bash scripts/release.sh", "ok"],
    ["bash scripts/gone.sh", "bash scripts/gone.sh", "suspect"],
    ["cargo test", "cargo test", "broken"],
    ["yarn run eslint .", "yarn run eslint .", "unchecked"],
    ["yarn run docs:build", "yarn run docs:build", "broken"],
    ["go install x@latest", "go install x@latest", "unchecked"],
    ["cargo install just", "cargo install just", "unchecked"],
    ["go version", "go version", "unchecked"],
    ["go test ./...", "go test ./...", "broken"],
    ["make -f checks.mk test", "make -f checks.mk test", "unchecked"],
    ["make --file=checks.mk test", "make --file=checks.mk test", "unchecked"],
    ["just -f other.just ship", "just -f other.just ship", "unchecked"],
    ["make -s deploy", "make -s deploy", "broken"],
    ["npm run --silent typecheck", "npm run --silent typecheck", "broken"],
    ["make -j 4 build", "make -j 4 build", "ok"],
    ["npm run <name>", "npm run <name>", "unchecked"],
  ];
  for (const [text, key, status] of cases) it(`${text} is ${status}`, async () => assert.equal((await check(`\`${text}\``))[key], status));

  it("skips commands in a comment, and keeps a comment mark inside code", async () => {
    assert.deepEqual(await check("<!-- `npm run nope` --> `npm test`\n<!-- `npm run nope`\n`npm run nope` --> `make build`"), { "npm test": "ok", "make build": "ok" });
    assert.deepEqual(await check("Write `<!--` first, then run `npm run nope`."), { "npm run nope": "broken" });
  });
  it("confirms go test when there is a module", async () => {
    assert.equal((await check("`go test`"))["go test"], "unchecked");
    assert.equal((await check("`go test -run X`", { "go.mod": "module x" }))["go test -run X"], "ok");
  });
  it("reads quotes the way a shell does", async () => {
    assert.deepEqual(await check('`npm run "test"` `npm run \'nope\'` `FOO="a b" npm run lint:fix -- "x && y"`'), { "npm run test": "ok", "npm run nope": "broken", "npm run lint:fix -- x && y": "ok" });
    assert.deepEqual(await check('`bash -c "npm run nope && npm run other"`'), { "bash -c npm run nope && npm run other": "unchecked" });
  });
  it("never calls a valid command broken, with or without a project here", async () => {
    // Each of these works without a manifest, or acts on another folder.
    const valid = [
      "go run golang.org/x/tools/cmd/stringer@latest", "go run main.go", "go build -o bin/x main.go", "go fmt main.go", "go vet main.go", "go env GOPATH", "go doc fmt", "go test --help",
      "cargo test --manifest-path ../core/Cargo.toml", "cargo build --help", "cargo check --version", "cargo fmt --manifest-path=x/Cargo.toml",
      "dotnet run app.cs", "dotnet build ../other/app.csproj", "dotnet --version", "mix format --help", "pytest --version", "ruff --version", "mypy --help", "ruff check ../other",
      "npm run --prefix ../other build", "npm --prefix ../other run build", "pnpm -C /srv/app run build", "npm test --prefix ../other", "yarn --cwd ../other run docs:build",
      "make -C ../other all", "make --version", "make --help", "make --directory=../other all", "just --list", "just --version", "just -d ../other -f ../other/justfile x", "just --working-directory ../x build",
      "make --directory tools test", "make -I include all", "make -W file.c all", "just --set mode fast build", "npm run --loglevel silent build", "pnpm run --reporter append-only build", "npm run --script-shell bash build",
      "npm run", "npm --version", "npm run --help", "pnpm dlx create-x", "npx vitest", "bunx tsc", "yarn dlx x", "bun run index.ts", "bun test", "node -e 1", "python -m http.server", "uvx ruff check",
    ];
    const text = valid.map((c) => `- \`${c}\``).join("\n");
    for (const files of [{ "AGENTS.md": text }, { ...FILES, "AGENTS.md": text }] as Record<string, string>[]) {
      const { commands } = checkFile("AGENTS.md", text, ground(await repo(files)));
      assert.deepEqual(commands.filter((c) => c.status === "broken" || c.status === "suspect").map((c) => `${c.text}: ${c.why}`), []);
    }
  });
  it("reads shell blocks and skips other languages", async () => {
    assert.deepEqual(await check("```bash\n$ npm test && npm run nope # why\n```\n```yaml\nnpm run other\n```"), { "npm test": "ok", "npm run nope": "broken" });
  });
  it("takes the meaning of a block from the paragraph before it", async () => {
    const block = "```sh\nbash scripts/gone.sh all\n```";
    assert.equal((await check(`From an \`acme/tools\` checkout:\n\n${block}`))["bash scripts/gone.sh all"], "unchecked");
    assert.equal((await check(`To release:\n\n${block}`))["bash scripts/gone.sh all"], "suspect");
  });
  it("does not read prose as commands", async () => {
    assert.deepEqual(await check("```\nmake sure the tests pass\ngo to the settings page\njust do it\n```\n[type](scope): summary"), { "make sure the tests pass": "unchecked", "go to the settings page": "unchecked", "just do it": "unchecked" });
    assert.equal((await check("```\n$ make deploy\n```"))["make deploy"], "broken");
  });
  it("sees through a script that does nothing", async () => {
    const idle = JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1', build: "true", ok: "echo a && tsc" } });
    assert.deepEqual(await check("`npm test` `npm run build` `npm run ok`", { "package.json": idle }), { "npm test": "broken", "npm run build": "broken", "npm run ok": "ok" });
  });
  it("does not guess about targets named by a variable", async () => {
    assert.equal((await check("`make lint`", { Makefile: "$(TOOLS):\n\tx\n" }))["make lint"], "unchecked");
  });
  it("does not guess when a Makefile includes others", async () => {
    assert.equal((await check("`make deploy`", { Makefile: "include common.mk\nbuild:\n" }))["make deploy"], "unchecked");
  });
  it("does not guess when a package.json cannot be parsed", async () => {
    assert.equal((await check("`npm run x`", { "packages/core/package.json": "{" }))["npm run x"], "unchecked");
  });
  it("drops environment variables and prompts", () => {
    assert.deepEqual(splitCommands("$ CI=1 FOO=bar npm run a | tee out; echo done"), [["npm", "run", "a"]]);
  });
});
