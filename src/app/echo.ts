/** echo.set: writes `voice.echoCancel` to config.json. Only the window's request reaches this: nothing Claude can reach imports src/app. */
import { updateConfigSection } from '../config-write.js';

export function writeEchoSwitch(file: string, enabled: boolean): void {
  updateConfigSection(file, 'voice', (old) => ({ ...old, echoCancel: enabled }));
}
