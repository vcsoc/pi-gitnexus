# @vcsoc/pi-gitnexus

Shareable pi package for GitNexus-powered code intelligence workflows.

## Includes

- prompts for common GitNexus tasks
- a `gitnexus` skill with bundled reference guidance
- reusable GitNexus instructions for semantic exploration and safe impact analysis

## Install

```bash
pi install npm:@vcsoc/pi-gitnexus
```

Project-local install:

```bash
pi install -l npm:@vcsoc/pi-gitnexus
```

One-off test:

```bash
pi -e npm:@vcsoc/pi-gitnexus
```

## Prompts

- `/gitnexus-explore`
- `/gitnexus-impact`
- `/gitnexus-debug`
- `/gitnexus-review`
- `/gitnexus-refactor`

## Skills

- `/skill:gitnexus`

## Notes

The skill reads bundled guidance from `docs/gitnexus.md`.
This package helps standardize GitNexus usage across repos, but users still need an indexed repository for the graph-backed tools to work.
