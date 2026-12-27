import greenhouse from './sites/greenhouse.io.json' with { type: 'json' };
import hackerNews from './sites/news.ycombinator.com.json' with { type: 'json' };
import x from './sites/x.com.json' with { type: 'json' };

/** The content of all files in `sites`, unchecked, as whoever uses them has to check them. */
export const SITE_FILES: readonly unknown[] = [greenhouse, hackerNews, x];
