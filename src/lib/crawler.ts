/**
 * user-agent로 크롤러인지 판단. 이름에 bot·crawler·spider·indexer가 들어가는 것 + 이름만으로는 안 걸리는 것.
 * "CUBOT"은 안드로이드 폰 브랜드라 제외. user-agent를 숨기는 크롤러는 못 거름
 */
const CRAWLER =
    /(?<!cu)bot|crawl|spider|slurp|indexer|scrap|meta-external|facebookexternalhit|facebookcatalog|exa-?(user|search)|(chatgpt|claude|perplexity|mistralai)-user|yeti\/|daum(oa)?\/|bingpreview|google-|-google|headlesschrome|lighthouse/i;

export const isCrawler = (userAgent: string | null | undefined) => CRAWLER.test(userAgent ?? "");
