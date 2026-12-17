## Contributing to Uppy

Fork the repository into your own account first. See the
[GitHub Help](https://help.github.com/articles/fork-a-repo/) article for
instructions.

After you have successfully forked the repository, clone it locally.

```sh
git clone https://github.com/[your-username]/uppy.git
cd uppy
```

We are using [Corepack][] to manage versions of [Yarn][]. Corepack comes
pre-installed with Node.js 16.x to 24.x. Node.js 25 and later no longer bundle
it, so install it through `npm`:

```sh
corepack -v || npm i -g corepack
corepack enable
```

[Corepack]: https://nodejs.org/api/corepack.html

[Yarn]: https://yarnpkg.com/

## Development

Install dependencies:

```bash
yarn install
```

Build all packages:

```bash
yarn build
```

### Development Commands

- `yarn dev` - Start development server at <http://localhost:5174>
- `yarn dev:with-companion` - Start dev server with Companion for cloud integrations
- `yarn start:companion` - Start only Companion server at <http://localhost:3020>
- `yarn build:watch` - Build packages in watch mode
- `yarn build:examples` - Build and type-check the examples and the dev playground
- `yarn test` - Run tests for all packages
- `yarn test:watch` - Run tests in watch mode
- `yarn typecheck` - Run TypeScript type checking
- `yarn check` - Run Biome linting and formatting

### Running minio tests

Tests for `@uppy/aws-s3` need a minio server running inside Docker, and in order to run those tests you must set the environment variable `VITE_MINIO_CONFIG="test_user,test_password,http://localhost:9002/test-bucket,us-east-1"` when running the tests.

### Headless components

When adding a new component to `@uppy/components`, you have to run `yarn migrate:components` from root
to migrate the Preact components to React, Svelte, and Vue.

This is not needed for changing existing components.

## Companion

If you’d like to work on features that the basic development version of Uppy
doesn’t support, such as Uppy integrations with Google Drive/Facebook
etc., you need to set up your `.env` file (copy the contents of `.env.example`
and adjust them based on what you need to work on), and run:

```bash
yarn run dev:with-companion
```

Or, if you only want to run the Companion server:

```bash
yarn run start:companion
```

This would get the Companion instance running on `http://localhost:3020`. It
recompiles with `tsc --watch` and runs under `node --watch`, so it will
automatically restart when files are changed.

### How the Authentication and Token mechanism works

This section describes how Authentication works between Companion and Providers.
While this behaviour is the same for all Providers (Dropbox, Google
Drive, etc.), we are going to be referring to Dropbox in place of any Provider
throughout this section.

The following steps describe the actions that take place when a user
Authenticates and Uploads from Dropbox through Companion:

- The visitor to a website with Uppy clicks `Connect to Dropbox`.
- Uppy sends a request to Companion, which in turn sends an OAuth request to
  Dropbox (Requires that OAuth credentials from Dropbox have been added to
  Companion).
- Dropbox asks the visitor to log in, and whether the Website should be allowed
  to access your files
- If the visitor agrees, Companion will receive a token from Dropbox, with which
  we can temporarily download files.
- Companion encrypts the token with a secret key and sends the encrypted token
  to Uppy (client)
- Every time the visitor clicks on a folder in Uppy, it asks Companion for the
  new list of files, with this question, the token (still encrypted by
  Companion) is sent along.
- Companion decrypts the token, requests the list of files from Dropbox and
  sends it to Uppy.
- When a file is selected for upload, Companion receives the token again
  according to this procedure, decrypts it again, and thereby downloads the file
  from Dropbox.
- As the bytes arrive, Companion uploads the bytes to the final destination
  (depending on the configuration: Apache, a Tus server, S3 bucket, etc).
- Companion reports progress to Uppy, as if it were a local upload.
- Completed!

## I18n and locales

For more information about how to contribute to translations, see
[the `@uppy/locales` contributing guide](https://uppy.io/docs/locales/#contributing-a-new-language).

## Uppy.io website

The [uppy.io](https://uppy.io/) website, docs and blog live in
[`website`](../website) and are built with
[Docusaurus](https://docusaurus.io/). The site uses the Uppy packages from this
repository, so build those first:

```sh
corepack yarn
corepack yarn build
```

Start a development server (most changes are reflected live):

```sh
corepack yarn workspace uppy-io dev
```

Format and lint (Biome, from the repository root, like the rest of the repo), then test and build:

```sh
corepack yarn check
corepack yarn workspace uppy-io build
corepack yarn workspace uppy-io test # needs a build
```

`website/static` only holds site assets such as icons and fonts (CI
rejects files over 100 KB). Blog images and videos live in
[transloadit/uppy-media](https://github.com/transloadit/uppy-media) and are
served from Transloadit’s Smart CDN at
`https://uppy-io-static.tlcdn.com/static/<path in that repo>`. To add media,
open a PR there first and use the CDN URL in the website once it’s merged; see
its README.

Pushes to `main` deploy the site to GitHub Pages
([`deploy-website.yml`](./workflows/deploy-website.yml)).

## Pull request and review policy

We trust each developer’s judgement. Default: self-review and merge. Ask a teammate for review when there’s a good reason to (see below).

### Hard rules

- Every PR gets at least one independent AI agent review before merging: a fresh agent that didn’t write the code (Dependabot patch/minor bumps and the changesets release PR are exempt).
- Use frontier AI models by default (the latest top-tier model of a major provider, not mini/fast variants), both for writing and for reviewing code.
- Companion must never ship breaking API changes, because it runs as a hosted Transloadit service. This covers HTTP endpoints, request/response shapes, config options/env vars, OAuth redirect URIs and compatibility with older `@uppy/companion-client` versions. Make changes additive and deprecate instead of removing.

### Request a review from a teammate when the PR

- adds roughly 50+ net lines of code (excluding tests, lockfiles, generated code and reformatting)
- adds new functionality or features
- adds or changes Companion endpoints
- touches security-sensitive code (auth, tokens, cookies, CORS, URL fetching in Companion)
- adds runtime dependencies, bumps a major dependency version, or changes CI/release/deploy workflows
- adds or changes public API in any package (breaking or not)

### Usually fine to merge after agent review and your own final review

- simple bug fixes
- refactors without behaviour change
- small, safe improvements that add little code or complexity
- improvements to dev tooling (e.g. dev server, internal scripts, test setup, linting config), but not CI/release/deploy workflows (see above)

### Before merging, evaluate (with the help of independent review agents)

- Is this change worth it?
- Is this the right approach? Before judging the diff, have the agent sketch how it would solve the problem from scratch, including one fundamentally different approach, then say keep, adjust or redo. A redo only when it is clearly worth the switching cost.
- What can be removed? Ask for a review only for unnecessary code: what can be deleted, inlined, or replaced by an existing helper, the standard library or an installed dependency, without losing behaviour, validation, error handling, security or accessibility. A skill such as `/ponytail-review` can do this pass.
