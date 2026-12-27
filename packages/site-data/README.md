# Site data

What Gloren knows about single sites. There is one file for each site in `src/sites`, named after it.

It is data and never code: it can say where something is, or what is true about a site, and nothing else. This package has no
dependencies, so that it can be released on its own.

## A file

```text
{
  "format": 1,
  "site": "lamps.example",
  "hosts": ["jobs.lamps.example"],
  "entries": { … },
  "account": { "name": "a#me" }
}
```

| | Says |
| --- | --- |
| `site` | What everything about the site is kept under, and the name of the file. Never change it. |
| `hosts` | Where the site is, without `www.`. The same as `site` when missing. |
| `entries` | Where its posts, jobs and links are, [see below](#entries). May be missing. |
| `account` | Where every page of the site shows who is signed in: `name` is [a place](#a-place), or several, with the name as in the field `author` of an entry. May be missing. |

`account` must only fit the person's own name, in a place where no stranger can write, such as the menu of the site. When in
doubt, leave it out: with a wrong one, Gloren takes somebody else's posts for theirs.

Whatever else Gloren should know about a site gets a part of its own beside these, with its schema in
[`site-data.ts`](../core/src/site-data.ts). An older Gloren skips parts that it does not know, and one that it cannot read
leaves the others alone. So a new part needs no new `format`.

## Entries

Gloren follows these rules to keep each post, job or link as an entry of its own, and to say "2 new jobs, 1 gone" instead of
showing which lines changed.

```json
{
  "examples": [{ "url": "https://jobs.lamps.example/careers", "least": 10 }],
  "finds": [
    {
      "kind": "job",
      "pages": ["/careers/**"],
      "list": "complete",
      "more": "a[rel='next']",
      "item": "li.job",
      "id": { "at": "a", "attribute": "href", "path": "/jobs/:id" },
      "fields": {
        "url": { "at": "a", "attribute": "href" },
        "title": { "at": "h3", "without": ".badge" },
        "place": [".place", ".location"]
      }
    }
  ]
}
```

| | Says |
| --- | --- |
| `examples` | Pages to try the rules on. `least` is how many entries they should find there at least, and `answers` for how many of them [what they answer](#what-an-entry-answers). |
| `finds` | The rules. The first that fits the page counts. |
| `kind` | `post`, `job` or `link`. Their fields are in [`entries.ts`](../core/src/entries.ts). |
| `pages` | The paths it is for. `*` is one part, a last `**` is all the rest. All pages when missing. |
| `list` | How to tell what is gone, [see below](#lists) |
| `more` | Something on the page that says that what is missing may only be elsewhere, such as a link to the next page. Then nothing counts as gone. |
| `item` | Each element that is an entry |
| `id` | What tells an entry from all others of its kind on the site, for ever |
| `fields` | Where each field is |
| `answers` | How to tell what a post answers, [see below](#what-an-entry-answers). May be missing. |
| `marks` | What the person did to an entry, [see below](#what-goes-into-the-notebook). May be missing. |
| `pictures` | A selector for the pictures and films that belong to what an entry says. May be missing. |

### Lists

| | The page shows | What is missing |
| --- | --- | --- |
| `complete` | All there are, such as the open jobs | is gone |
| `latest` | The latest first, such as a profile. Needs the field `at`. | is gone when the two around it are now next to each other |
| `part` | Some of them, such as a timeline or a search | says nothing |

When this differs from page to page, `list` has a word for each path, and the first that fits counts. `pages` is not needed then:

```json
"list": { "/home": "part", "/*": "latest", "/**": "part" }
```

### A place

A selector alone means the text of the first element that fits. More is possible:

| | Does |
| --- | --- |
| `at` | The selector. Without it, the element looked in is the one that is meant. |
| `from` | Look in the `item` (as usual), in the `next` element after it, or anywhere on the `page` |
| `around` | Look in the closest element around the item that fits this |
| `without` | Leave out a part of the text, such as a badge |
| `attribute` | Take an attribute, not the text. Addresses in `href` and `src` are made whole. |
| `starts` | The value begins with this, such as `@`, which is left out |
| `path` | The value is an address. Take the part of its path that has a name, as in `/*/status/:id`. |
| `parameter` | The value is an address. Take what it says after this name, as `id` in `item?id=1`. |
| `zone` | What the site means when it leaves out the zone of a time, such as `Z` |
| `snowflake` | The value is a number that begins with a time, as on X |

With `starts`, `path` or `parameter`, elements whose value does not fit are passed over. Otherwise only the first element
counts, even if it is empty.

Several places in a list are tried one after another. That is how one rule fits a site for people who are signed in and for
those who are not.

### What an entry answers

`answers` fills the fields `to`, whom a post answers, and `parent`, the id of what it answers. Never write these two into
`fields`. Say whichever of these the site shows:

```json
"answers": {
  "to": { "at": ".replying-to a", "starts": "@" },
  "id": { "at": "a.parent", "attribute": "href", "parameter": "id" },
  "depth": { "at": "td.ind", "attribute": "indent" },
  "joined": ".line-above",
  "page": { "id": { "at": ".opened", "attribute": "id" }, "author": ".opened .by", "end": "h2.others" }
}
```

| | For a site that |
| --- | --- |
| `to`, `id` | says it in the post itself. Each is a place, or several. |
| `depth` | moves an answer to the right: a place with a number, from 0 on. A post answers the closest one before it that is less deep. |
| `joined` | shows a line or the like between two posts: something in the lower one. It answers the one right before it. |
| `page` | has a page for each thing, with the answers below. `id` and `author` are places on the whole page. After an `end`, posts are about something else. |

The first that says something counts, in this order. A post inside another one answers that in any case. What is answered can be
an entry of another kind, such as the link that comments are about, if both have their `id` from the same numbers.

### What goes into the notebook

A post that the person likes can go into their notebook, if the rule says how to see that:

```json
"marks": { "liked": "button.like[aria-pressed='true']" },
"pictures": "img.photo, video.film"
```

- `liked` is a selector for something in the item that is only there while the person who is signed in likes it. `liked` is the
  only mark so far.
- Gloren only counts what changes right after the person pressed something, and asks once for the site.
- `pictures` leaves out the face of the author, pictures that stand for a letter, and those of a quoted post.
- `pnpm rules` cannot try `marks`, because a stranger likes nothing. Try them in Gloren while signed in.

### Rules that last

- Prefer what the site needs itself: addresses, `role`, `aria-label`, `data-testid`. Class names such as `css-1dbjc4n` change
  with every release.
- Take the `id` from an address or an attribute, and never from the text. A job with a new title is still the same job.
- An item without an id is skipped. That is a good way to leave out advertisements.
- When in doubt, a list is a `part`. A missed "gone" is better than a wrong one. X, for example, shows a profile with the
  latest first only to those who are signed in, so its `more` is something that only the others see.
- Gloren can show an entry as it looked. It takes `item`, and the element after it where a place is in `next`. So choose the
  element that has all of the entry in it, and nothing else.

### Trying a rule

```bash
pnpm build
pnpm rules ./my-site.json          # on its examples, with what each field finds
pnpm rules x.com                   # one of the sites that are here
```

This visits the real pages as a stranger. For a page that needs a sign-in, and to see whether `account` is right, open it in
Gloren with your file. The collection says who you are on which site:

```bash
GLOREN_SITE_DATA=/path/to/my-site.json pnpm app
```

Then add the file to `src/sites` and to `src/index.ts`. The tests check that it is well formed.
