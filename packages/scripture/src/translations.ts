/** Translations WellsGem can offer. Each one is public domain per its eBible.org page (checked December 2026). Add another only after reading its license and recording it in LICENSES.md. */
export interface TranslationInfo { id: string; abbreviation: string; name: string; description: string; notice: string; licenseUrl: string }
export const DEFAULT_TRANSLATION = 'engwebp';
export const TRANSLATIONS: TranslationInfo[] = [
  { id: 'engwebp', abbreviation: 'WEB', name: 'World English Bible', description: 'Modern English that stays close to the original languages. An update of the American Standard Version.',
    notice: 'The World English Bible is in the public domain. "World English Bible" is a trademark of eBible.org: if the text is changed in any way, it must not be called the World English Bible.', licenseUrl: 'https://ebible.org/Scriptures/details.php?id=engwebp' },
  { id: 'engbsb', abbreviation: 'BSB', name: 'Berean Standard Bible', description: 'Modern English that balances word-for-word accuracy with readability.',
    notice: 'The Holy Bible, Berean Standard Bible, BSB is produced in cooperation with Bible Hub, Discovery Bible, OpenBible.com, and the Berean Bible Translation Committee. This text of God\u2019s Word has been dedicated to the public domain. Apps that keep the verbatim text may use the Berean name; a changed text should not.', licenseUrl: 'https://ebible.org/details.php?id=engbsb' },
  { id: 'eng-kjv2006', abbreviation: 'KJV', name: 'King James Version', description: 'The classic 1769 text of the 1611 translation, in older English.',
    notice: 'The King James Version (1769 text) is in the public domain. In the United Kingdom the Crown holds letters patent for printing it; that has no effect elsewhere. Text courtesy of the Crosswire Bible Society and eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=eng-kjv2006' },
  { id: 'eng-asv', abbreviation: 'ASV', name: 'American Standard Version', description: 'The 1901 American revision of the King James Version, careful and literal, in older English.',
    notice: 'The American Standard Version (1901) is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=eng-asv' },
  { id: 'engylt', abbreviation: 'YLT', name: "Young's Literal Translation", description: 'Robert Young\u2019s 1898 ultra-literal translation, keeping Hebrew/Greek tenses and word order.',
    notice: 'Young\u2019s Literal Translation (1898) is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=engylt' },
  { id: 'engBBE', abbreviation: 'BBE', name: 'Bible in Basic English', description: 'The 1949 translation in simple English using a limited vocabulary. Easiest to read aloud.',
    notice: 'The Bible in Basic English (1949) is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=engBBE' },
  { id: 'engdarby', abbreviation: 'Darby', name: 'Darby Translation', description: 'John Nelson Darby\u2019s 1890 literal translation, close to the original languages.',
    notice: 'The Darby Translation (1890) is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=engdarby' },
  { id: 'enggnv', abbreviation: 'Geneva', name: 'Geneva Bible 1599', description: 'The 1599 Geneva Bible, the Bible of Shakespeare and the Pilgrims, in early modern English.',
    notice: 'The Geneva Bible (1599) is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=enggnv' },
  { id: 'engwebu', abbreviation: 'WEBU', name: 'World English Bible Updated', description: 'An update of the World English Bible with modernised language and punctuation.',
    notice: 'The World English Bible Updated is in the public domain. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=engwebu' },
  // LSV is NOT public domain — CC BY-SA 4.0. Kept separate so it does not enter NARRATION_TRANSLATIONS.
  // Only add if you update the file header above + LICENSES.md to allow CC BY-SA.
  // { id: 'englsv', abbreviation: 'LSV', name: 'Literal Standard Version', description: 'A modern literal translation in the tradition of Young\u2019s Literal Translation.',
  //   notice: 'Literal Standard Version © Covenant Press — CC BY-SA 4.0. Text courtesy of eBible.org.', licenseUrl: 'https://ebible.org/details.php?id=englsv' },
];
export const translationById = (id: string): TranslationInfo | undefined => TRANSLATIONS.find((t) => t.id === id);

/** Translations that may be read aloud with the natural voice: public domain only (owner-approved). */
export const NARRATION_TRANSLATIONS: readonly string[] = ['engwebp', 'engbsb', 'eng-kjv2006', 'eng-asv', 'engylt', 'engBBE', 'engdarby', 'enggnv', 'engwebu'];
