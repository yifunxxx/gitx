# Security

## Supported versions

Security fixes are applied to the latest published release on [GitHub Releases](https://github.com/yifunxxx/gitx/releases/latest).

## Report a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's private vulnerability reporting for this repository if it is enabled, or contact the maintainer through the GitHub account that owns `yifunxxx/gitx`. Include:

- affected version and operating system
- steps to reproduce
- impact you observed

Do not include secrets, tokens, or private repository contents.

## Update packages

Windows in-app updates download GitHub Release assets, then check the file SHA-256 against the digest published by the GitHub Releases API. A missing or mismatched hash stops the install. URL prefix checks alone are not treated as proof that the file is intact.

This check is not a substitute for OS code signing.

## Signing

Current Windows installers are unsigned. Current macOS packages are ad-hoc signed and not notarized. SmartScreen and Gatekeeper may warn. See the release notes for the packages you install.
