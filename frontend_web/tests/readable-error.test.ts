import { describe, expect, it } from 'vitest';
import { readableError } from '../src/components/block/chat/readable-error';

describe('readableError', () => {
  it.each([
    'litellm.APIConnectionError: DatarobotException - litellm.Timeout: Connection timed out.',
    'litellm.MidStreamFallbackError: DatarobotException - Timeout on reading data from socket',
  ])('explains a model that took too long', message => {
    expect(readableError(message)).toMatch(/^The model took too long to answer/);
  });

  it('leaves other errors as they are', () => {
    expect(readableError('Budget exceeded')).toBe('Budget exceeded');
  });
});
