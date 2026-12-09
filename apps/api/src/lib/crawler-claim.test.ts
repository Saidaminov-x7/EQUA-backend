import { describe, expect, it } from 'vitest';
import { classifyCrawlerClaim } from './crawler-claim';

describe('crawler user-agent claims', () => {
  it.each([
    ['OAI-SearchBot/1.0', 'OAI_SEARCH'], ['GPTBot/1.0', 'GPT'],
    ['ChatGPT-User/1.0', 'CHATGPT_USER'], ['Googlebot/2.1', 'GOOGLE'],
    ['bingbot/2.0', 'BING'], ['Claude-SearchBot/1.0', 'CLAUDE_SEARCH'],
    ['Claude-User/1.0', 'CLAUDE_USER'], ['PerplexityBot/1.0', 'PERPLEXITY_SEARCH'],
    ['Perplexity-User/1.0', 'PERPLEXITY_USER'], ['Example crawler', 'OTHER_BOT'],
    ['Mozilla/5.0', 'UNCLASSIFIED'],
  ])('classifies %s without verifying identity', (userAgent, claim) => {
    expect(classifyCrawlerClaim(userAgent)).toEqual({ claim, confidence: 'UNVERIFIED' });
  });

  it('does not treat an embedded name or a missing header as a verified bot', () => {
    expect(classifyCrawlerClaim('NotGooglebotSuffix')).toEqual({ claim: 'UNCLASSIFIED', confidence: 'UNVERIFIED' });
    expect(classifyCrawlerClaim(undefined)).toEqual({ claim: 'UNCLASSIFIED', confidence: 'UNVERIFIED' });
  });
});
