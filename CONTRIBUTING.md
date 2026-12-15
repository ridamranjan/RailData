# Contributing to RailData

The Node.js application lives in `RailData/`. Its API handlers are in `src/api/v1/`, shared utilities in `src/common/`, and the browser interface in `frontend/playground/`. Tests mirror the implementation under `tests/`. The root Python package has [separate instructions](docs/python-api.md).

1. Create a branch and keep changes scoped to one feature or fix.
2. Run `npm ci` and `npm test` inside `RailData/`. For Python changes, also run the Python tests described in the setup guide.
3. Cover success, missing records and provider failures. Use synthetic fixtures and temporary databases so tests can run without provider access.
4. If you add an endpoint, update its availability in the playground, the API documentation and matching tests.
5. Review `git diff --cached` before pushing. Keep local settings, credentials, passenger data, cookies, CAPTCHA images and runtime databases out of commits.

Include the behaviour change and test results in your pull request. For interface changes, include a screenshot containing only safe sample data.
