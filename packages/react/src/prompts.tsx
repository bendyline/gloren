import {
  type AdvicePrompts,
  type GlorenHost,
  LONGEST_PART,
  type PromptPart,
} from '@bendyline/gloren';
import { useCallback, useState } from 'react';
import { Goal, useSettings } from './advice.tsx';
import { useData } from './use-data.ts';
import { TextButton } from './versions.tsx';

const ACT_PARTS = {
  like: 'When to recommend a like',
  repost: 'When to recommend a repost',
  reply: 'When to recommend a reply',
} as const;

/** What a model is told for recommendations and drafts. The person can change what is a matter of taste. */
export function PromptSettings({ host }: { host: GlorenHost }) {
  const settings = useSettings(host);
  const [prompts] = useData<AdvicePrompts | null>(
    host,
    useCallback(() => host.getPrompts(), [host]),
    null,
  );
  if (!settings || !prompts) return null;
  const part = (name: PromptPart, label: string) => {
    const own = settings.advicePrompts[name] ?? null;
    return (
      <Part
        key={`${name} ${own}`}
        label={label}
        own={own}
        usual={prompts.parts[name]}
        change={(words) => changePart(host, name, words)}
      />
    );
  };
  return (
    <>
      <section className="gl-prompts">
        <h2>Which posts AI recommends</h2>
        <p className="gl-quiet">
          AI reads these words before it reads any post. “They” is you. Change the words, or write
          your own, if you want other recommendations. What you write goes to the model that you
          chose, on this computer or elsewhere.
        </p>
        <Goal host={host} />
        {part(settings.adviceGoal, 'What that means')}
        {(Object.keys(ACT_PARTS) as (keyof typeof ACT_PARTS)[]).map((act) =>
          part(act, ACT_PARTS[act]),
        )}
      </section>
      <section className="gl-prompts">
        <h2>How AI writes for you</h2>
        {part('draft', 'How a draft of a reply or a post should sound')}
      </section>
      <section className="gl-prompts">
        <h2>All that AI is told</h2>
        <p className="gl-quiet">
          The whole text for x.com, with your words in it. For some other sites, it also says what
          is special there, such as that an upvote on reddit.com is anonymous. After it come the
          posts, what you stand for, what fits from your notebook if AI may look through that, and
          your own words about recommendations once more. The rest stays as it is. It keeps posts
          from giving orders to AI, and AI from making things up about you.
        </p>
        <Whole name="For recommendations" text={prompts.whole.advice} />
        <Whole name="For a draft" text={prompts.whole.draft} />
      </section>
    </>
  );
}

/** Null goes back to the words of Gloren. */
async function changePart(host: GlorenHost, part: PromptPart, words: string | null): Promise<void> {
  // As they are now, for the person may have changed another part just before.
  const { [part]: _before, ...others } = (await host.getSettings()).advicePrompts;
  await host.changeSettings({ advicePrompts: words ? { ...others, [part]: words } : others });
}

function Part({
  label,
  own,
  usual,
  change,
}: {
  label: string;
  own: string | null;
  usual: string;
  change: (words: string | null) => Promise<void>;
}) {
  const saved = own ?? usual;
  const [text, setText] = useState(saved);
  return (
    <div className="gl-prompt">
      <label className="gl-own-words">
        {label}
        <textarea
          className="gl-input"
          maxLength={LONGEST_PART}
          value={text}
          onChange={({ currentTarget }) => setText(currentTarget.value)}
          onBlur={() => {
            const words = text.trim();
            const isUsual = words === '' || words === usual;
            // Where nothing is saved, nothing draws this again with the words of Gloren.
            if (isUsual) setText(usual);
            if (words !== saved) void change(isUsual ? null : words);
          }}
        />
      </label>
      {own !== null && (
        <TextButton onClick={() => void change(null)}>Go back to Gloren’s words</TextButton>
      )}
    </div>
  );
}

const Whole = ({ name, text }: { name: string; text: string }) => (
  <details className="gl-prompt-whole">
    <summary>{name}</summary>
    <pre>{text}</pre>
  </details>
);
