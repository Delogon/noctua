import { useT } from '@renderer/lib/i18n'
import { EncryptionSection } from './EncryptionSection'
import { SheetShell } from './SheetShell'

/** Settings › Encryption: OpenPGP and S/MIME keys, automatic encryption and key lookup. */
export function EncryptionSheet(): React.JSX.Element {
  const t = useT()
  return (
    <SheetShell title={t('setEncryption')} sub={t('encryptionSheetSub')}>
      <EncryptionSection />
    </SheetShell>
  )
}
