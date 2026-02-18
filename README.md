# Workflow Drift Inspector

A practical MVP for DevOps/dev teams who struggle with CI workflow drift across repositories.

## Why this project
From community pain points (Reddit r/devops and GitHub discussions), teams often report that sharing and keeping CI pipelines consistent across dozens of repos is painful.

This tool compares two GitHub Actions workflow YAML files and gives:
- Drift health score
- Missing/extra jobs detection
- Step-level diff detection
- Actionable remediation checklist
- JSON export for audit trails

## Live demo
https://mibragimov.github.io/workflow-drift-inspector/

## Features
- Semantic YAML parsing using `js-yaml`
- Job-level and step-level drift analysis
- Runs-on mismatch detection
- Remediation plan generator
- Local persistence + report download

## Stack (rotated)
- Plain HTML/CSS/JavaScript (no framework)
- `js-yaml` browser bundle
- GitHub Pages for hosting

## Run locally
Just open `index.html` in a browser.

## Sources for idea discovery
- r/devops discussions on GitHub Actions CI/CD pain points
- GitHub issues discussing CI/CD standardization pain points
- awesome workflow automation / workflow engines lists
