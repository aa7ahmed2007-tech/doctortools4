import html2canvas from 'html2canvas';

export function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  type = 'image/png',
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to convert canvas to Blob'));
        }
      },
      type,
      quality
    );
  });
}

export async function captureElementToCanvas(
  containerEl: HTMLElement,
  customWidth = 850,
  isPdf = false
): Promise<HTMLCanvasElement> {
  if (!containerEl) {
    throw new Error('Element to capture not found');
  }

  // Safely resolve the exact card element whether containerEl is an ancestor, the card itself, or a child inside the card
  const element: HTMLElement =
    (containerEl.id === 'invoice-card' || containerEl.id === 'pdf-export-card'
      ? containerEl
      : null) ||
    (containerEl.closest('#invoice-card') as HTMLElement) ||
    (containerEl.closest('#pdf-export-card') as HTMLElement) ||
    (containerEl.querySelector('#invoice-card') as HTMLElement) ||
    (containerEl.querySelector('#pdf-export-card') as HTMLElement) ||
    (document.getElementById('invoice-card') as HTMLElement) ||
    containerEl;

  // Force wrapper to visible if using the hidden share print ref
  const parent = element.closest('#hidden-share-invoice-print') as HTMLElement;
  if (parent) {
    parent.style.opacity = '1';
    parent.style.zIndex = '9999';
  }

  const targetWidth = customWidth || 850;

  // Wait for any uncached images within the card to load (with a fast 1200ms timeout safeguard)
  const images = Array.from(element.querySelectorAll('img'));
  if (images.some((img) => !img.complete)) {
    await Promise.race([
      Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise((res) => {
            img.onload = res;
            img.onerror = res;
          });
        })
      ),
      new Promise((r) => setTimeout(r, 1200)),
    ]);
  }

  // Yield a single animation frame (~16ms) so layout is settled
  await new Promise<void>((r) => requestAnimationFrame(() => r()));

  try {
    const canvas = await html2canvas(element, {
      scale: 1.6,
      logging: false,
      backgroundColor: '#ffffff',
      useCORS: true,
      allowTaint: true,
      width: targetWidth,
      windowWidth: targetWidth,
      scrollX: 0,
      scrollY: 0,
      ignoreElements: (el) => {
        // Keep the target element, all of its ancestors, and all of its non-hidden descendants
        if (el === element || el.contains(element)) return false;
        if (element.contains(el)) {
          return el.classList?.contains('print:hidden') || false;
        }
        // Keep <head> and stylesheet tags so CSS rules are preserved
        const tag = el.tagName?.toUpperCase();
        if (tag === 'HEAD' || tag === 'STYLE' || tag === 'LINK') return false;
        if (document.head && document.head.contains(el)) return false;
        // Skip cloning unrelated DOM branches
        return true;
      },
      onclone: (clonedDoc) => {
        const hiddenElements = clonedDoc.querySelectorAll('.print\\:hidden');
        hiddenElements.forEach((el) => {
          (el as HTMLElement).style.display = 'none';
        });

        const clonedCard = (clonedDoc.getElementById('invoice-card') ||
          clonedDoc.getElementById('pdf-export-card') ||
          (element.id ? clonedDoc.getElementById(element.id) : null)) as HTMLElement | null;

        if (clonedCard) {
          // Ensure no scrollable/fixed ancestor clips the card when the user has scrolled the preview
          let curr: HTMLElement | null = clonedCard.parentElement;
          while (curr && curr !== clonedDoc.body && curr !== clonedDoc.documentElement) {
            curr.style.position = 'static';
            curr.style.overflow = 'visible';
            curr.style.height = 'auto';
            curr.style.maxHeight = 'none';
            curr = curr.parentElement;
          }

          clonedCard.style.margin = '0';
          clonedCard.style.width = `${targetWidth}px`;
          clonedCard.style.maxWidth = 'none';

          // Lock all images inside the cloned card to compact pixel bounds so html2canvas never renders intrinsic oversized dimensions
          const clonedImages = Array.from(clonedCard.querySelectorAll('img'));
          clonedImages.forEach((img, idx) => {
            const origImg = images[idx];
            const rect = origImg?.getBoundingClientRect();
            const w = rect && rect.width > 0 && rect.width <= 64 ? Math.round(rect.width) : 42;
            const h = rect && rect.height > 0 && rect.height <= 64 ? Math.round(rect.height) : 42;
            img.style.width = `${w}px`;
            img.style.height = `${h}px`;
            img.style.maxWidth = `${w}px`;
            img.style.maxHeight = `${h}px`;
            img.style.objectFit = 'contain';
            img.setAttribute('width', String(w));
            img.setAttribute('height', String(h));
          });

          if (isPdf) {
            const cardWidth = targetWidth;
            const pageHeightPx = Math.floor(cardWidth * (297 / 210)); // ~1202px for 850px width

            const breakableElements = Array.from(
              clonedCard.querySelectorAll('tr, .break-inside-avoid')
            );

            const cardRect = clonedCard.getBoundingClientRect();

            breakableElements.forEach((el) => {
              const elRect = el.getBoundingClientRect();

              const topRelativeToCard = elRect.top - cardRect.top;
              const bottomRelativeToCard = elRect.bottom - cardRect.top;

              const startPage = Math.floor(topRelativeToCard / pageHeightPx) + 1;
              const endPage = Math.floor(bottomRelativeToCard / pageHeightPx) + 1;

              if (endPage > startPage && topRelativeToCard < startPage * pageHeightPx) {
                const shiftNeeded = startPage * pageHeightPx - topRelativeToCard;

                if (el.tagName.toLowerCase() === 'tr') {
                  const spacer = clonedDoc.createElement('tr');
                  spacer.style.height = `${shiftNeeded + 2}px`;
                  const td = clonedDoc.createElement('td');
                  td.colSpan = 20;
                  td.style.border = 'none';
                  td.style.padding = '0';
                  td.style.backgroundColor = 'transparent';
                  spacer.appendChild(td);
                  if (el.parentNode) {
                    el.parentNode.insertBefore(spacer, el);
                  }
                } else {
                  const spacer = clonedDoc.createElement('div');
                  spacer.style.height = `${shiftNeeded + 2}px`;
                  spacer.style.width = '100%';
                  spacer.style.backgroundColor = 'transparent';
                  if (el.parentNode) {
                    el.parentNode.insertBefore(spacer, el);
                  }
                }
              }
            });

            const rawHeight = clonedCard.scrollHeight || clonedCard.offsetHeight;
            const totalPages = Math.max(1, Math.ceil((rawHeight - 10) / pageHeightPx));
            const exactTargetHeight = totalPages * pageHeightPx;

            clonedCard.style.height = `${exactTargetHeight}px`;
            clonedCard.style.minHeight = `${exactTargetHeight}px`;
            clonedCard.style.maxHeight = `${exactTargetHeight}px`;
            clonedCard.style.boxSizing = 'border-box';
          }
        }
      },
    });

    if (parent) {
      parent.style.opacity = '0.01';
      parent.style.zIndex = '-9999';
    }

    return canvas;
  } catch (error: any) {
    if (parent) {
      parent.style.opacity = '0.01';
      parent.style.zIndex = '-9999';
    }
    throw new Error(`html2canvas failed: ${error?.message || String(error)}`);
  }
}
