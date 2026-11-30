import { handleCandyMessage, handleUserMessage } from '@/consumers/message-handlers';
import { DlqMessage, processWithDlq } from '@/consumers/process-message';

const message = (topic: string, value: string) => ({ topic, partition: 0, offset: '7', key: 'k', value, headers: { 'x-request-id': 'r1' } });

const deps = () => {
  const sent: DlqMessage[] = [];
  return {
    sent,
    sendToDlq: jest.fn(async (m: DlqMessage) => void sent.push(m)),
    sleep: jest.fn(async () => undefined),
  };
};

describe('a user or candy message', () => {
  it('is handled once when it works', async () => {
    const d = deps();
    const handler = jest.fn(async () => undefined);

    await processWithDlq(message('candy', '{}'), handler, d);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(d.sendToDlq).not.toHaveBeenCalled();
  });

  it('is retried after a passing failure', async () => {
    const d = deps();
    const handler = jest.fn().mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(undefined);

    await processWithDlq(message('user', '{}'), handler, d);

    expect(handler).toHaveBeenCalledTimes(2);
    expect(d.sendToDlq).not.toHaveBeenCalled();
  });

  it('goes to the dead-letter topic once the retries run out', async () => {
    const d = deps();
    const handler = jest.fn().mockRejectedValue(new Error('still down'));

    await processWithDlq(message('candy', '{"a":1}'), handler, d);

    expect(handler).toHaveBeenCalledTimes(4);
    expect(d.sent).toEqual([
      {
        topic: 'candy.dlq',
        key: 'k',
        value: '{"a":1}',
        headers: {
          'x-request-id': 'r1',
          'x-error': 'still down',
          'x-attempts': '4',
          'x-consumer': 'order-service',
          'x-original-topic': 'candy',
          'x-original-partition': '0',
          'x-original-offset': '7',
        },
      },
    ]);
  });

  it.each([
    ['candy', 'not json', handleCandyMessage],
    ['candy', '{"name":"no id"}', handleCandyMessage],
    ['user', '{}', handleUserMessage],
  ] as const)('on %s that cannot be read (%s) goes there at once', async (topic, value, handle) => {
    const d = deps();

    await processWithDlq(message(topic, value), () => handle(value), d);

    expect(d.sleep).not.toHaveBeenCalled();
    expect(d.sent[0]).toMatchObject({ topic: `${topic}.dlq`, headers: { 'x-attempts': '1' } });
  });

  it('is left for redelivery if it cannot be published to the dead-letter topic', async () => {
    const d = deps();
    d.sendToDlq.mockRejectedValue(new Error('broker gone'));

    await expect(processWithDlq(message('user', 'nope'), () => handleUserMessage('nope'), d)).rejects.toThrow('broker gone');
  });
});
