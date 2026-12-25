import { DEVICE_CHOICES_ID, DEVICE_CHOICES_SCRIPT } from '@/lib/device-choices'

/** First in the body, before anything the choices decide about (lib/device-choices.ts). */
export function DeviceChoices() {
  return (
    <>
      <div id={DEVICE_CHOICES_ID} hidden suppressHydrationWarning />
      <script dangerouslySetInnerHTML={{ __html: DEVICE_CHOICES_SCRIPT }} />
    </>
  )
}
