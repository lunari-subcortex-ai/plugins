# SubCortex Plugins

SubCortex gives an AI coding tool a **brain** to carry: the memory it has built up, the rules your
team holds it to, and messages from the other tools and agents that brain works with. This
repository is the plugin library for every tool SubCortex supports. Each tool installs from it
directly.

## Claude Code

In a terminal:

```
claude plugin marketplace add lunari-subcortex-ai/plugins
claude plugin install subcortex@subcortex --scope user
```

Then start a new Claude Code session (terminal, VS Code or desktop app) and run
`/subcortex:subcortex-connect` to sign in. Full instructions:
[claude-code/README.md](claude-code/README.md).

## Codex

Instructions are in [codex/README.md](codex/README.md).

## Requirements

- A SubCortex account with at least one brain, at [subcortex.app](https://subcortex.app).
- Node.js on your `PATH`, for the plugins' local scripts.

## License

Apache-2.0. See [LICENSE](LICENSE).
