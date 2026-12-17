import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas-pro';
import type { Invoice } from '@/store/billingStore';
import { snapshotInvoiceStylesheets } from './invoiceSnapshotStyles';
import { MARGIN_PT, measureKeepBlocks, pageGeometry, planPages } from './invoicePages';

/**
 * Ensure the fonts we style the invoice with are actually loaded before we
 * snapshot. On the web the browser lazy-loads @fontsource CSS the first time
 * a glyph is requested, and html2canvas measures text with the fallback while
 * the browser paints with the real font once it arrives — producing the
 * "words with no spaces" desktop bug. Explicitly awaiting each face fixes it.
 */
async function preloadInvoiceFonts(doc: Document) {
  const fonts = doc.fonts;
  if (!fonts?.load) return;
  const faces = [
    '400 12px "Space Grotesk"',
    '500 12px "Space Grotesk"',
    '600 12px "Space Grotesk"',
    '700 12px "Space Grotesk"',
    '400 12px "JetBrains Mono"',
    '500 12px "JetBrains Mono"',
  ];
  try {
    await Promise.all(faces.map((f) => fonts.load(f).catch(() => null)));
    await fonts.ready;
  } catch {
    /* ignore — fall through to render */
  }
}

/**
 * Renders the given DOM node (an invoice template at US-Letter pixel size)
 * to a PDF and triggers a download. Long invoices continue on numbered pages,
 * broken between rows; one that runs slightly long is fitted onto one page.
 *
 * Quality strategy:
 * - Render at 3x device pixels for sharp text on retina + print
 * - Encode as high-quality JPEG (much smaller than PNG, no visible loss for invoices)
 * - Map canvas pixels 1:1 to US-Letter points so nothing is upscaled
 */
export async function downloadInvoicePdfFromNode(node: HTMLElement, invoice: Invoice, filename?: string) {
  const source = node.ownerDocument;
  await preloadInvoiceFonts(source);
  const installStyles = snapshotInvoiceStylesheets(source);
  // Measured before the snapshot, in the same layout the snapshot is taken from.
  const keep = measureKeepBlocks(node);

  // The offscreen invoice host can produce a black image with SVG
  // foreignObject rendering without throwing. Use the DOM renderer after
  // fonts have loaded so a successful download contains the actual invoice.
  const canvas = await html2canvas(node, {
    scale: 3,
    backgroundColor: '#ffffff',
    useCORS: true,
    allowTaint: false,
    logging: false,
    windowWidth: node.offsetWidth,
    windowHeight: node.offsetHeight,
    onclone: async clone => {
      installStyles(clone);
      // Font readiness in the app does not imply readiness in the PDF frame.
      await preloadInvoiceFonts(clone);
    },
  });

  const pdf = new jsPDF({ unit: 'pt', format: 'letter', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();   // 612pt
  const pageHeight = pdf.internal.pageSize.getHeight(); // 792pt

  // Pages break between rows and blocks, never through them (see invoicePages.ts).
  const geo = pageGeometry(node.offsetWidth);
  const plan = planPages(node.offsetHeight, keep, geo);
  const pxToCanvas = canvas.height / node.offsetHeight;
  const pages = plan.slices.length;

  plan.slices.forEach((slice, i) => {
    if (i > 0) pdf.addPage();
    const sy = Math.round(slice.start * pxToCanvas);
    const sh = Math.max(1, Math.round((slice.end - slice.start) * pxToCanvas));
    const part = document.createElement('canvas');
    part.width = canvas.width;
    part.height = sh;
    const ctx = part.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the PDF page.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, part.width, part.height);
    ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);
    // JPEG at 0.95 quality — visually lossless for line art / text, ~10x smaller than PNG
    const img = part.toDataURL('image/jpeg', 0.95);
    // A slightly long invoice is fitted onto its one page; otherwise 1px of invoice is 1/pxPerPt pt.
    const width = pageWidth * plan.scale;
    const height = ((slice.end - slice.start) / geo.pxPerPt) * plan.scale;
    const x = (pageWidth - width) / 2;
    const y = i === 0 ? 0 : MARGIN_PT.continuedTop;
    pdf.addImage(img, 'JPEG', x, y, width, height, undefined, 'FAST');
    if (pages > 1) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8);
      pdf.setTextColor(140);
      pdf.text(`${invoice.invoiceNumber} · Page ${i + 1} of ${pages}`, pageWidth - 56, pageHeight - 20, { align: 'right' });
    }
  });

  pdf.save(filename || `${invoice.invoiceNumber}.pdf`);
}
