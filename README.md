<h1 align="center">AI Story</h1>

<p align="center">
  Write interactive fiction with AI, one scene at a time. Then listen to your book aloud.
</p>

<p align="center">
  <strong><a href="https://aistory.ratanajaya.dev/">Try AI Story ↗</a></strong>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://aistory.ratanajaya.dev/templates/new">Create your own world</a>
</p>

<a href="https://aistory.ratanajaya.dev/">
  <img src="./_docs/images/story-library.png" width="100%" alt="AI Story’s illustrated library with The Lantern Road, Signal from the Silent Stars, and The Bookshop at Low Tide">
</a>

<p align="center">
  <em>Pick a cover to read a free sample. No sign-in or trial credits required.</em>
</p>

## Try writing the ending first

Lena picks up a distress call in her own voice. It’s dated eleven days in the future. Then someone knocks.

Open [Signal from the Silent Stars](https://aistory.ratanajaya.dev/), choose **Start Book**, and select **Start → End**. Give the AI just two lines.

> **Start** — Lena unlocks the airlock. The corridor is empty.
>
> **End** — On the security footage, she sees herself knocking from the other side.

![The AI Story editor showing Lena’s scene and the two directions entered in Start → End mode](./_docs/images/story-editor.png)

Watch the AI write the scene between those moments. Now change the ending. What if the person knocking is still outside?

## From one scene to a book

- **Build a world.** [Start with a premise](https://aistory.ratanajaya.dev/templates/new) and shape the setting, writing style, and opening scene.
- **Direct a story arc.** Set a destination, revise the AI’s plan, and review the draft before adding it to your book.
- **Keep the details straight.** Review what the AI remembers about characters, places, and promises before it writes the next scene.
- **Listen back.** Hear a single passage or play through the book with generated narration.

<p align="center">
  <strong><a href="https://aistory.ratanajaya.dev/">Explore the library at aistory.ratanajaya.dev →</a></strong>
</p>

---

<details>
<summary><strong>Tech stack and local setup</strong></summary>

AI Story uses Next.js App Router, React, TypeScript, Tailwind CSS, MongoDB, and NextAuth.

```sh
npm ci
cp .env.example .env.local
```

Configure MongoDB, Google OAuth, and Cloud Storage in `.env.local` using [the example file](./.env.example). Set a fresh `AUTH_SECRET` and remove `AUTH_SESSION_OVERRIDE` for Google sign-in.

Run `npm run dev` and open [localhost:7002](http://localhost:7002). Add a provider key in the app to enable generation.

Run `npm test`, `npm run lint`, and `npm run build` to verify changes.

</details>
