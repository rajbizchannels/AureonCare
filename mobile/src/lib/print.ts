import * as Print from 'expo-print';

/**
 * Hand a complete HTML document to the phone's own print sheet.
 *
 * PDFs from the server (sick notes, superbills, statements, meal plans) go
 * through src/lib/viewer.ts instead, which downloads them and offers View
 * and Share.
 */
export async function printDocument(html: string): Promise<void> {
  await Print.printAsync({ html });
}
