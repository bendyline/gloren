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
  "account": { "name": "a#me" },
  "people": { "page": "https://jobs.lamps.example/user/:name" },
  "actions": { "reply": "https://jobs.lamps.example/new?to=:id&text=:text" }
}
```

| | Says |
| --- | --- |
| `site` | What everything about the site is kept under, and the name of the file. Never change it. |
| `hosts` | Where the site is, without `www.`. The same as `site` when missing. |
| `entries` | Where its posts, jobs, links or search results are, [see below](#entries). May be missing. |
| `account` | Where every page of the site shows who is signed in: `name` is [a place](#a-place), or several, with the name as in the field `author` of an entry. May be missing. |
| `people` | What holds for everybody there. `page` is the address of somebody's own page, with `:name` for their name as in the field `author` of an entry. It has to be on one of the `hosts`. With `"byName": true`, cards name people by the field `name`, as on LinkedIn, where `author` is only a part of an address. May be missing. |
| `actions` | What a person can do with posts, [see below](#what-a-person-can-do-with-posts). May be missing. |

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
| `kind` | `post`, `job`, `link`, `result` or `answer`. Their fields are in [`entries.ts`](../core/src/entries.ts). |
| `pages` | The paths it is for. `*` is one part, a last `**` is all the rest. All pages when missing. |
| `list` | How to tell what is gone, [see below](#lists) |
| `more` | Something on the page that says that what is missing may only be elsewhere, such as a link to the next page. Then nothing counts as gone. |
| `item` | Each element that is an entry |
| `id` | What tells an entry from all others of its kind on the site, for ever |
| `fields` | Where each field is |
| `beside` | What else is on these pages, [see below](#what-is-beside-a-list). May be missing. |
| `answers` | How to tell what a post answers, [see below](#what-an-entry-answers). May be missing. |
| `marks` | What the person did to an entry, [see below](#what-goes-into-the-notebook). May be missing. |
| `pictures` | A selector for the pictures and films that belong to what an entry says. May be missing. |
| `face` | A selector for the picture of whoever wrote an entry, [see below](#who-wrote-it). May be missing. |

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
| `from` | Look in the `item` (as usual), in the `next` element after it, or anywhere on the `page`. With `address`, the value is the address of the page itself, and with `id` the id of the entry. |
| `around` | Look in the closest element around the item that fits this |
| `says` | The name of another field. Only an element that has the text of that field in it counts, such as the link of whoever is in `name`, and not of who shared the post. |
| `without` | Leave out a part of the text, such as a badge |
| `attribute` | Take an attribute, not the text. Addresses in `href` and `src` are made whole. |
| `starts` | The value begins with this, such as `@`, which is left out |
| `until` | This is in the value, and is left out with all that comes after it |
| `path` | The value is an address. Take the part of its path that has a name, as in `/*/status/:id`. |
| `parameter` | The value is an address. Take what it says after this name, as `id` in `item?id=1`. |
| `base64` | The value is packed behind these letters, as in the links of Bing: `a1` for `u=a1aHR0cHM6…` |
| `protobuf` | The value is a message of Protocol Buffers in base64. Take the number (`sint64`) that these fields lead to, as in `2.1` for the first field of the message in the second. |
| `zone` | What the site means when it leaves out the zone of a time, such as `Z` |
| `snowflake` | The value is a number that begins with a time, as on X. Say from which moment it counts, in milliseconds since 1970. LinkedIn counts from `0`. |
| `prepend` | Put this before the value at last |

They work in this order, from top to bottom. With `starts`, `until`, `path`, `parameter`, `base64` or `protobuf`, elements whose
value does not fit are passed over. Otherwise only the first element counts, even if it is empty.

The last few are for a page that says little about its posts. LinkedIn only has a packed number in the name of an element, and
both the address and the time of the post follow from it:

```json
"id": {
  "at": "[id*='-replaceableCommentTools']",
  "attribute": "id",
  "until": "-replaceableCommentTools",
  "protobuf": "1.1",
  "prepend": "urn:li:activity:"
},
"fields": {
  "url": { "from": "id", "prepend": "https://www.linkedin.com/feed/update/" },
  "at": { "from": "id", "starts": "urn:li:activity:", "snowflake": 0 }
}
```

Several places in a list are tried one after another. That is how one rule fits a site for people who are signed in and for
those who are not.

### What is beside a list

A page can show more than its list, such as the answer of an AI above the results of a search. `beside` has a short rule for each
such thing, with a `kind` of its own and with `item`, `id` and `fields`:

```json
"beside": [
  {
    "kind": "answer",
    "item": "#ai-answer",
    "id": { "from": "address", "parameter": "q" },
    "fields": {
      "title": { "from": "address", "parameter": "q" },
      "text": { "without": "button, .source" }
    }
  }
]
```

- Gloren keeps it like any other entry, but only the list says whether the page has changed. An AI says the same in other words
  each time.
- An `answer` is known by what was asked, and has what was said last. Without a `text` it is none yet, so an empty place for it
  does no harm.
- A `result` is known by where it leads. When several searches find the same page, it is one entry.
- `pnpm rules` says what it found beside the list. Finding nothing is no failure, for not every search gets an answer.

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

### The title of a post

On most sites a post is only a `text`. On Reddit it also has a `title`, and often nothing else. There, `group` is the community that it
was posted to, as people write it: `r/lamps`. Keep the title out of `text`, for Gloren shows both.

### What a post quotes

Some sites show the post of somebody else inside of a post that comments on it. The fields `quotes`, with the author as in `author`, and
`quoted`, with what it says, are for that:

```json
"fields": {
  "text": ".said:not(.quoted *)",
  "quotes": { "at": ".quoted a", "attribute": "href", "path": "/:author/*" },
  "quoted": ".quoted .said"
}
```

- Keep it out of `text`, for those are not the words of the author.
- If the quoted post fits `item`, Gloren takes it for an answer. Then leave it out there, such as with `:not(article *)`.

### The language of a post

[Recommendations](#what-a-person-can-do-with-posts) leave out posts that were written in a language that the person does not
have. For that, a post has two fields:

```json
"fields": {
  "language": { "at": ".said", "attribute": "lang" },
  "translated": { "at": ".note", "starts": "Translated from " }
}
```

- `language` is what the site takes the text for. `translated` is the language that the post was written in, where the site shows a
  translation in its place. Then only this one counts.
- Both can be a code such as `zh-TW`, or a few words with the name of the language in English. Gloren keeps the plain code, `zh`. It passes over
  codes that stand for none, such as `und`, and those that a site made up, such as `qme`.
- Keep the text of the post out of `translated`, for anybody can begin one with these words, and that of a quoted post as well.
- Without both, or with one that Gloren does not know, a post counts as one in the person's language.

### What goes into the notebook

A post that the person likes can go into their notebook, if the rule says how to see that:

```json
"marks": { "liked": "button.like[aria-pressed='true']" },
"pictures": "img.photo, video.film"
```

- `liked` is a selector for something in the item that is only there while the person who is signed in likes it. `reposted` is the
  same for a post that they shared again. It does not go into the notebook, but
  [recommendations](#what-a-person-can-do-with-posts) need it.
- No selector gets into a shadow root. `{ "shadow": "button[aria-pressed='true']" }` looks into the one of the item itself, if it is
  open. Each mark can also have several in a list, and any of them is enough.
- Gloren only counts what changes right after the person pressed something, and asks once for the site.
- `pictures` leaves out the face of the author, pictures that stand for a letter, and those of a quoted post.
- `pnpm rules` cannot try `marks`, because a stranger likes nothing. Try them in Gloren while signed in.

### Who wrote it

With a post, Gloren keeps a little about its author, and can then show all that is from them. The field `author` tells them from
all others on the site, so it has to be the name in an address, such as `foobar`, and not the one that people see. That one is
`name`.

- `people`, at the top of the file, says where everybody has their own page. It is the one address that counts, on whichever host
  of the site the post was. Gloren follows it for posts that were saved before, too.
- `face` is a selector for the author's picture in a post. When it finds several, the first that is theirs counts. One in a link is
  only theirs if the link leads to their own page, for a post can also show who shared it.
- Leave out what a site does not have. Hacker News, for example, has no pictures of people.
- `pnpm rules` says for how many entries the page itself leads to the same profile, and how many have a picture.

### What a person can do with posts

With a part `actions`, AI can recommend what to do with the posts on a site. It needs a rule that finds entries of the kind `post`.

```json
"actions": {
  "reply": "https://x.com/intent/tweet?in_reply_to=:id&text=:text",
  "post": "https://x.com/intent/tweet?text=:text",
  "longest": 280
}
```

| | Says |
| --- | --- |
| `reply` | The address of the form for a reply, with `:id` for the `id` of the post and `:text` for the draft |
| `post` | The address of the form for a post of one's own |
| `longest` | How many characters a post can have |
| `like` | What the site calls a like, if that is another word: `{ "name": "Upvote", "done": "Upvoted", "icon": "arrow" }`. Without `icon`, it is a heart. |
| `customs` | What is special about the site, in a few sentences for the model: who sees a like, what people think of a reply, what is not worth one. "They" is the person. |

- Each may be missing. Without an address, the person copies the draft. `{}` is enough to have recommendations at all.
- Only take an address that opens a form and sends nothing by itself. The person has to press the button there.
- A like is only recommended if the rule has the mark `liked`, and a repost only with `reposted`. Otherwise Gloren could not tell
  whether the person did it already.
- `pnpm rules` cannot try the forms, because they need a sign-in.
- `customs` is a part of the instructions of the model. So write it yourself, and never take it from a page of the site. Say only what a
  model would get wrong otherwise. That an upvote is anonymous, for example, changes what it does for somebody's standing.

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

This visits the real pages as a stranger. Google takes such a stranger for a robot, so `google.com.json` has no examples, and
has to be tried in Gloren, and so does Reddit. Bing shows strangers its results, but no answer of its AI. LinkedIn shows them another
page than those who are signed in, and its rule is for both. For those, for a page that needs a
sign-in, and to see whether `account` is right, open it in Gloren with your file. The collection says who you are on which site:

```bash
GLOREN_SITE_DATA=/path/to/my-site.json pnpm app
```

Then add the file to `src/sites` and to `src/index.ts`. The tests check that it is well formed.
