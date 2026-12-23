import VariantPicker from '@theme/variant-picker';
import { Component } from '@theme/component';
import { debounce, isDesktopBreakpoint, mediaQueryLarge } from '@theme/utilities';
import { ThemeEvents, VariantSelectedEvent, VariantUpdateEvent, SlideshowSelectEvent } from '@theme/events';
import { morph } from '@theme/morph';

/**
 * A custom element that displays a product card.
 *
 * @typedef {object} Refs
 * @property {HTMLAnchorElement} productCardLink - The product card link element.
 * @property {import('slideshow').Slideshow} [slideshow] - The slideshow component.
 * @property {import('quick-add').QuickAddComponent} [quickAdd] - The quick add component.
 * @property {HTMLElement} [cardGallery] - The card gallery component.
 *
 * @extends {Component<Refs>}
 */
export class ProductCard extends Component {
  requiredRefs = ['productCardLink'];

  get productPageUrl() {
    return this.refs.productCardLink.href;
  }

  #fetchProductPageHandler = () => {
    if (this.variantPicker?.hasAttribute('data-image-fallback')) return;
    if (!this.refs.quickAdd?.cachedProductHtml) {
      this.refs.quickAdd?.fetchProductPage(this.productPageUrl);
    }
  };

  connectedCallback() {
    super.connectedCallback();

    const link = this.refs.productCardLink;
    if (!(link instanceof HTMLAnchorElement)) throw new Error('Product card link not found');
    this.#handleQuickAdd();

    this.addEventListener(ThemeEvents.variantUpdate, this.#handleVariantUpdate);
    this.addEventListener(ThemeEvents.variantSelected, this.#handleVariantSelected);
    this.addEventListener(SlideshowSelectEvent.eventName, this.#handleSlideshowSelect);
    mediaQueryLarge.addEventListener('change', this.#handleQuickAdd);

    if (this.dataset.productVariantsSize === '1') return;

    link.addEventListener('click', this.navigateToProduct);

    // Preload the next image on the slideshow to avoid white flashes on previewImage
    setTimeout(() => {
      if (this.refs.slideshow?.isNested) {
        this.#preloadNextPreviewImage();
      }
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.refs.productCardLink.removeEventListener('click', this.navigateToProduct);
  }

  #preloadNextPreviewImage() {
    const currentSlide = this.refs.slideshow?.slides?.[this.refs.slideshow?.current];
    currentSlide?.nextElementSibling?.querySelector('img[loading="lazy"]')?.removeAttribute('loading');
  }

  /**
   * Handles the quick add event.
   */
  #handleQuickAdd = () => {
    this.removeEventListener('pointerenter', this.#fetchProductPageHandler);
    this.removeEventListener('focusin', this.#fetchProductPageHandler);

    if (isDesktopBreakpoint()) {
      this.addEventListener('pointerenter', this.#fetchProductPageHandler);
      this.addEventListener('focusin', this.#fetchProductPageHandler);
    }
  };

  /**
   * Handles the variant selected event.
   * @param {VariantSelectedEvent} event - The variant selected event.
   */
  #handleVariantSelected = (event) => {
    const picker = this.variantPicker;
    if (event.target !== picker) {
      picker?.updateSelectedOption(event.detail.resource.id);
      return;
    }

    // A customer can click Add before the section response arrives.
    this.#syncQuickAdd();
    if (!picker?.hasAttribute('data-image-fallback')) return;
    const selected = picker.selectedOption;
    if (!selected?.dataset.variantId || !selected.dataset.optionMediaId) return;

    // Mirror the localized tooltip for touch users. The radio already announces it.
    const stock = picker.querySelector('.card-swatch-stock');
    if (stock) stock.textContent = selected.dataset.optionAvailable === 'false' ? selected.title : '';

    // Commit immediately, including keyboard changes and clicks before a price response.
    const url = new URL(this.productPageUrl);
    url.searchParams.delete('option_values');
    url.searchParams.set('variant', selected.dataset.variantId);
    this.refs.productCardLink.href = url.href;
    this.#previousSlideIndex = null;
    this.previewVariant(selected.dataset.optionMediaId);
    const image = this.refs.slideshow?.slides?.find(
      (slide) => slide.getAttribute('slide-id') === selected.dataset.optionMediaId
    )?.querySelector('img');
    const transition = this.closest('product-card-link');
    if (image?.src && transition) {
      const preview = new URL(image.src);
      preview.searchParams.set('width', '500');
      transition.setAttribute('data-featured-media-url', preview.href);
    }
  };

  /**
   * Handles the variant update event.
   * Updates price, checks for unavailable variants, and updates product URL.
   * @param {VariantUpdateEvent} event - The variant update event.
   */
  #handleVariantUpdate = (event) => {
    // Stop the event from bubbling up to the section, variant updates triggered from product cards are fully handled
    // by this component and should not affect anything outside the card.
    event.stopPropagation();

    this.updatePrice(event);
    // Image fallback keeps the original Quick Add chooser and its full set of options.
    if (this.variantPicker?.hasAttribute('data-image-fallback')) return;
    this.#syncQuickAdd(event.detail.resource);
    this.#updateProductUrl(event);
    this.refs.quickAdd?.fetchProductPage(this.productPageUrl);

    if (event.target !== this.variantPicker) {
      this.variantPicker?.updateVariantPicker(event.detail.data.html);
    }

    this.#updateVariantImages();
    this.#previousSlideIndex = null;
  };

  /**
   * Updates the DOM with a new price.
   * @param {VariantUpdateEvent} event - The variant update event.
   */
  updatePrice(event) {
    const priceContainer = this.querySelectorAll(`product-price [ref='priceContainer']`)[1];
    const newPriceElements = event.detail.data.html.querySelectorAll(`product-price [ref='priceContainer']`);
    const newPriceElement = newPriceElements[1] ?? newPriceElements[0];

    if (newPriceElement && priceContainer) {
      morph(priceContainer, newPriceElement);
      requestAnimationFrame(() => priceContainer.closest('product-price')?.updateSaleLabelLayout?.());
    }
  }

  /**
   * Updates the product URL based on the variant update event.
   * @param {VariantUpdateEvent} event - The variant update event.
   */
  #updateProductUrl(event) {
    const anchorElement = event.detail.data.html?.querySelector('product-card a');
    const featuredMediaUrl = event.detail.data.html
      ?.querySelector('product-card-link')
      ?.getAttribute('data-featured-media-url');

    // If the product card is inside a product link, update the product link's featured media URL
    if (featuredMediaUrl && this.closest('product-card-link'))
      this.closest('product-card-link')?.setAttribute('data-featured-media-url', featuredMediaUrl);

    if (anchorElement instanceof HTMLAnchorElement) {
      // If the href is empty, don't update the product URL eg: unavailable variant
      if (anchorElement.getAttribute('href')?.trim() === '') return;

      this.refs.productCardLink.href = anchorElement.href;
    }
  }

  /**
   * Keep the direct add form local to this card. Card variant events stop here,
   * so the section-level product form listener cannot update its SKU.
   * @param {VariantUpdateEvent['detail']['resource']} [variant]
   */
  #syncQuickAdd(variant) {
    const selected = this.variantPicker?.selectedOption;
    const button = this.querySelector('.quick-add__button--add');
    if (!selected || !(button instanceof HTMLButtonElement)) return;

    const input = button.form?.querySelector('input[name="id"]');
    const id = selected.dataset.variantId;
    const available = selected.dataset.optionAvailable === 'true' && !!id &&
      (variant === undefined || (variant?.available && String(variant.id) === id));

    button.disabled = !available || !(input instanceof HTMLInputElement);
    if (!(input instanceof HTMLInputElement)) return;
    input.disabled = button.disabled;
    input.value = id ?? '';

    // Do not animate the previous SKU while its replacement is still loading.
    const container = button.closest('add-to-cart-component');
    const image = variant?.featured_media?.preview_image?.src;
    if (!available || !image) {
      container?.removeAttribute('data-product-variant-media');
      return;
    }
    const thumbnail = new URL(image, location.origin);
    thumbnail.searchParams.set('width', '100');
    container?.setAttribute('data-product-variant-media', thumbnail.href);
  }

  /**
   * Hide the variant images that are not for the selected variant.
   */
  #updateVariantImages() {
    const { slideshow } = this.refs;
    if (!this.variantPicker?.selectedOption) {
      return;
    }

    const selectedImageId = this.variantPicker?.selectedOption.dataset.optionMediaId;

    if (slideshow && selectedImageId) {
      const { slides = [] } = slideshow.refs;

      for (const slide of slides) {
        if (slide.getAttribute('variant-image') == null) continue;

        slide.hidden = slide.getAttribute('slide-id') !== selectedImageId;
      }
    }
  }

  /**
   * Gets all variant inputs.
   * @returns {NodeListOf<HTMLInputElement>} All variant input elements.
   */
  get allVariants() {
    return this.querySelectorAll('input[data-variant-id]');
  }

  /**
   * Gets the variant picker component.
   * @returns {VariantPicker | null} The variant picker component.
   */
  get variantPicker() {
    return this.querySelector('swatches-variant-picker-component');
  }
  /** @type {number | null} */
  #previousSlideIndex = null;

  /**
   * Handles the slideshow select event.
   * @param {SlideshowSelectEvent} event - The slideshow select event.
   */
  #handleSlideshowSelect = (event) => {
    if (event.detail.userInitiated) {
      this.#previousSlideIndex = event.detail.index;
    }
  };

  /**
   * Previews a variant.
   * @param {string} id - The id of the variant to preview.
   */
  previewVariant(id) {
    const { slideshow } = this.refs;

    if (!slideshow) return;

    this.resetVariant.cancel();
    slideshow.select({ id }, undefined, { animate: false });
  }

  /**
   * Previews the next image.
   * @param {PointerEvent} event - The pointer event.
   */
  previewImage(event) {
    const { slideshow } = this.refs;

    if (!slideshow || event.pointerType !== 'mouse') return;

    this.resetVariant.cancel();

    // Do not replace a chosen design with an unrelated image on the way to its link.
    if (this.variantPicker?.hasAttribute('data-image-fallback') && this.variantPicker.selectedOption) {
      this.#resetVariant();
      return;
    }

    if (this.#previousSlideIndex != null && this.#previousSlideIndex > 0) {
      slideshow.select(this.#previousSlideIndex, undefined, { animate: false });
    } else {
      slideshow.next(undefined, { animate: false });
      setTimeout(() => this.#preloadNextPreviewImage());
    }
  }

  /**
 * Previews the next image only on mouse pointer (not touch).
 * @param {PointerEvent} event
 */
previewImageOnMouse = (event) => {
  if (event.pointerType !== 'mouse') return;
  this.previewImage(event);
};

/**
 * Resets the image only on mouse pointer (not touch).
 * @param {PointerEvent} event
 */
resetImageOnMouse = (event) => {
  if (event.pointerType !== 'mouse') return;
  this.resetImage();
};

  /**
   * Resets the image to the variant image.
   */
  resetImage() {
    const { slideshow } = this.refs;
    if (!this.variantPicker) {
      if (!slideshow) return;
      slideshow.previous(undefined, { animate: false });
    } else {
      this.#resetVariant();
    }
  }

  /**
   * Resets the image to the variant image.
   */
  #resetVariant = () => {
    const { slideshow } = this.refs;

    if (!slideshow) return;

    const picker = this.variantPicker;
    const chosenId = picker?.hasAttribute('data-image-fallback') && picker.selectedOption?.dataset.optionMediaId;
    if (chosenId) {
      slideshow.select({ id: chosenId }, undefined, { animate: false });
      return;
    }

    const defaultSlide = slideshow.defaultSlide;
    const slideId = defaultSlide?.getAttribute('slide-id');
    if (defaultSlide && slideshow.slides?.includes(defaultSlide) && slideId) {
      slideshow.select({ id: slideId }, undefined, { animate: false });
      return;
    } else if (!this.variantPicker?.selectedOption) {
      slideshow.previous(undefined, { animate: false });
      return;
    }

    const id = this.variantPicker.selectedOption.dataset.optionMediaId;
    if (!id) {
      slideshow.previous(undefined, { animate: false });
      return;
    }

    slideshow.select({ id }, undefined, { animate: false });
  };

  /**
   * Intercepts the click event on the product card anchor, we want
   * to use this to add an intermediate state to the history.
   * This intermediate state captures the page we were on so that we
   * navigate back to the same page when the user navigates back.
   * In addition to that it captures the product card anchor so that we
   * have the specific product card in view.
   *
   * @param {Event} event
   */
  navigateToProduct = (event) => {
    if (!(event.target instanceof HTMLAnchorElement)) return;

    // The delegated anchor handler also receives clicks from its nested radio labels.
    const origin = event.composedPath()[0];
    if (origin instanceof Element && origin.closest('[data-image-fallback]')) return;

    const productCardAnchor = event.target.getAttribute('id');
    if (!productCardAnchor) return;

    const url = new URL(window.location.href);
    const parent = event.target.closest('li');
    url.hash = productCardAnchor;
    if (parent && parent.dataset.page) {
      url.searchParams.set('page', parent.dataset.page);
    }
    history.replaceState({}, '', url.toString());
  };

  /**
   * Resets the variant.
   */
  resetVariant = debounce(this.#resetVariant, 100);
}

if (!customElements.get('product-card')) {
  customElements.define('product-card', ProductCard);
}

/**
 * A custom element that displays a variant picker with swatches.
 *
 * @typedef {object} SwatchesRefs
 * @property {HTMLElement} overflowList
 *
 * @extends {VariantPicker<SwatchesRefs>}
 */
class SwatchesVariantPickerComponent extends VariantPicker {
  /** @param {Event} event */
  variantChanged(event) {
    if (!this.hasAttribute('data-image-fallback')) return super.variantChanged(event);
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.variantId) return;
    this.dispatchEvent(new VariantSelectedEvent({ id: input.dataset.optionValueId ?? '' }));

    // Only prices need server rendering. A concrete SKU also works for sparse option matrices.
    if (this.hasAttribute('data-variable-price')) {
      const url = new URL(this.dataset.productUrl, location.origin);
      url.search = new URLSearchParams({
        section_id: 'section-rendering-product-card',
        variant: input.dataset.variantId,
      }).toString();
      this.fetchUpdatedSection(url.href);
    }
  }

  /** @param {Document} html */
  updateVariantPicker(html) {
    // The fallback list is independent of the selected SKU. Preserve focus and expanded rows.
    if (!this.hasAttribute('data-image-fallback')) return super.updateVariantPicker(html);
  }

  /**
   * Shows all swatches.
   * @param {Event} [event] - The event that triggered the show all swatches.
   */
  showAllSwatches(event) {
    event?.preventDefault();

    const { overflowList } = this.refs;

    if (overflowList instanceof OverflowList) {
      overflowList.showAll();
    }
  }
}

if (!customElements.get('swatches-variant-picker-component')) {
  customElements.define('swatches-variant-picker-component', SwatchesVariantPickerComponent);
}
