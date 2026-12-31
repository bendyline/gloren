import bing from './sites/bing.com.json' with { type: 'json' };
import duckDuckGo from './sites/duckduckgo.com.json' with { type: 'json' };
import google from './sites/google.com.json' with { type: 'json' };
import greenhouse from './sites/greenhouse.io.json' with { type: 'json' };
import linkedIn from './sites/linkedin.com.json' with { type: 'json' };
import hackerNews from './sites/news.ycombinator.com.json' with { type: 'json' };
import reddit from './sites/reddit.com.json' with { type: 'json' };
import x from './sites/x.com.json' with { type: 'json' };

/** The content of all files in `sites`, unchecked, as whoever uses them has to check them. */
export const SITE_FILES: readonly unknown[] = [
  bing,
  duckDuckGo,
  google,
  greenhouse,
  linkedIn,
  hackerNews,
  reddit,
  x,
];
