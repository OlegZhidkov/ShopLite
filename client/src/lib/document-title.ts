import { useEffect } from 'react';

/** Sets the browser tab title, for example "Cart – ShopLite". */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} – ShopLite`;
  }, [title]);
}
