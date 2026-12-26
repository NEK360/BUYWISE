import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, PackageSearch } from 'lucide-react';
import { productImageGalleryUrls, productImageUrls, type ProductImageAvailability } from './productImages';
import type { Offer } from './types';

type Props = {
  offer: Pick<Offer, 'title' | 'imageUrl' | 'images'>;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
  gallery?: boolean;
  onAvailabilityChange?: (state: ProductImageAvailability) => void;
};

/** Shared, safe image handling for cards, detail views, favorites, and cart rows. */
export function ProductImage({
  offer,
  className = '',
  interactive = false,
  onClick,
  gallery = false,
  onAvailabilityChange,
}: Props) {
  const urls = useMemo(() => productImageUrls(offer), [offer.imageUrl, offer.images]);
  const signature = urls.join('\n');
  const galleryUrls = useMemo(() => productImageGalleryUrls(offer), [signature]);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Set<number>>(() => new Set());
  const [yandexOriginReferrerUrl, setYandexOriginReferrerUrl] = useState<string | null>(null);
  const availabilityCallback = useRef(onAvailabilityChange);
  availabilityCallback.current = onAvailabilityChange;

  useEffect(() => {
    setIndex(0);
    setFailed(new Set());
    setYandexOriginReferrerUrl(null);
    if (!urls.length) availabilityCallback.current?.('unavailable');
  }, [signature]);

  const current = urls[index];
  const isYandexImage = Boolean(current && /^https:\/\/avatars\.mds(?:t)?\.yandex\.net\//iu.test(current));
  const markFailedAndAdvance = () => {
    // First retry a Yandex CDN URL with only the site origin as Referer.
    // Some CDN edges reject no-referrer requests; never send the full page URL.
    if (isYandexImage && yandexOriginReferrerUrl !== current) {
      setYandexOriginReferrerUrl(current);
      return;
    }
    const nextFailed = new Set(failed);
    nextFailed.add(index);
    setFailed(nextFailed);
    const next = urls.findIndex((_, candidateIndex) => candidateIndex !== index && !nextFailed.has(candidateIndex));
    if (next >= 0) setIndex(next);
    else {
      setIndex(-1);
      availabilityCallback.current?.('unavailable');
    }
  };
  const gallerySourceUrl = (value: string | undefined) => {
    if (!value || !value.endsWith('/optimize')) return value;
    const original = value.slice(0, -'/optimize'.length) + '/orig';
    return urls.includes(original) ? original : value;
  };
  const galleryIndex = galleryUrls.indexOf(gallerySourceUrl(current) ?? '');
  const move = (direction: -1 | 1) => {
    if (galleryUrls.length < 2) return;
    const currentGalleryIndex = galleryIndex >= 0 ? galleryIndex : 0;
    for (let offset = 1; offset <= galleryUrls.length; offset += 1) {
      const candidateUrl = galleryUrls[(currentGalleryIndex + direction * offset + galleryUrls.length * 2) % galleryUrls.length];
      const candidate = urls.indexOf(candidateUrl);
      if (candidate >= 0 && !failed.has(candidate)) {
        setIndex(candidate);
        return;
      }
    }
  };

  const yandexReferrerPolicy = isYandexImage && yandexOriginReferrerUrl === current
    ? 'strict-origin-when-cross-origin'
    : 'no-referrer';
  const contents = current
    ? <img key={isYandexImage && yandexOriginReferrerUrl === current ? 'yandex-origin-retry' : 'default-referrer'} src={current} alt={offer.title} loading="lazy" decoding="async" referrerPolicy={isYandexImage ? yandexReferrerPolicy : 'strict-origin-when-cross-origin'} onLoad={() => availabilityCallback.current?.('loaded')} onError={markFailedAndAdvance} />
    : <span className="product-image-unavailable" role="img" aria-label={`Фото недоступно: ${offer.title}`}><PackageSearch size={22} aria-hidden="true" /><span>Извините, фото не загрузилось</span></span>;

  return <div className={`product-image-frame ${className}`} data-image-available={current ? 'pending' : 'no'}>
    {interactive && onClick
      ? <button type="button" className="product-image-trigger" onClick={onClick} aria-label={`Открыть карточку товара: ${offer.title}`}>{contents}</button>
      : contents}
    {gallery && galleryUrls.length > 1 && current && <>
      <button type="button" className="gallery-arrow gallery-prev" onClick={() => move(-1)} aria-label="Предыдущее фото"><ChevronLeft size={19} /></button>
      <button type="button" className="gallery-arrow gallery-next" onClick={() => move(1)} aria-label="Следующее фото"><ChevronRight size={19} /></button>
      <span className="gallery-count">{(galleryIndex >= 0 ? galleryIndex : 0) + 1} / {galleryUrls.length}</span>
    </>}
  </div>;
}
