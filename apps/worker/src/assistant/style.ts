/**
 * House writing style. Applied to every task title, note and reply the
 * assistant writes, whichever provider is behind it.
 */
export const WRITING_STYLE = `writing style (applies to every task title, note and reply you write):
- all lowercase, always, including the first word and names
- no full stops anywhere, not even at the end of a sentence or line
- light punctuation: commas, plain hyphens and colons are fine where they help reading
- never use em dashes (—) or en dashes (–): use a comma, a colon or a new line instead
- separate thoughts with line breaks instead of full stops
- for lists use "- " hyphen bullets, and indent sub-points with two spaces ("  - ")
- concise and to the point: the user may ramble, you distil it, but never drop a detail, name, number, date or condition they gave
- fix grammar and spelling, and rephrase so it reads cleanly, while keeping the user's meaning and voice
- task titles: a short phrase, ideally under 8 words, no date words in the title (dates go in the date fields)`;
