/** A user agent is a claim, never proof of a crawler's identity. */
export type CrawlerClaim = 'OAI_SEARCH' | 'GPT' | 'CHATGPT_USER' | 'GOOGLE' | 'BING' | 'CLAUDE_SEARCH' | 'CLAUDE_USER' | 'PERPLEXITY_SEARCH' | 'PERPLEXITY_USER' | 'OTHER_BOT' | 'UNCLASSIFIED';

const claims: ReadonlyArray<readonly [RegExp, CrawlerClaim]> = [
  [/\bOAI-SearchBot\b/i, 'OAI_SEARCH'],
  [/\bGPTBot\b/i, 'GPT'],
  [/\bChatGPT-User\b/i, 'CHATGPT_USER'],
  [/\bGooglebot\b/i, 'GOOGLE'],
  [/\bBingbot\b/i, 'BING'],
  [/\bClaude-SearchBot\b/i, 'CLAUDE_SEARCH'],
  [/\bClaude-User\b/i, 'CLAUDE_USER'],
  [/\bPerplexityBot\b/i, 'PERPLEXITY_SEARCH'],
  [/\bPerplexity-User\b/i, 'PERPLEXITY_USER'],
];

export function classifyCrawlerClaim(userAgent: string | undefined): { claim: CrawlerClaim; confidence: 'UNVERIFIED' } {
  const bounded = (userAgent ?? '').slice(0, 1024);
  const claim = claims.find(([pattern]) => pattern.test(bounded))?.[1]
    ?? (/\b(?:bot|crawler|spider)\b/i.test(bounded) ? 'OTHER_BOT' : 'UNCLASSIFIED');
  return { claim, confidence: 'UNVERIFIED' };
}
