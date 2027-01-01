import { nextTick } from 'vue';

export async function pickColor(host: ParentNode, value: string) {
  const trigger = host.querySelector<HTMLButtonElement>('.cp-trigger');
  if (!trigger) throw new Error('Missing color picker');
  trigger.click();
  await nextTick();
  const input = document.querySelector<HTMLInputElement>('.cp input[aria-label="HEX"]');
  if (!input) throw new Error('Missing HEX field');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await nextTick();
}
