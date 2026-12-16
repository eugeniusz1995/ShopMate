const cardModule = new URL('./shopmate-app-card.js', import.meta.url);
cardModule.search = new URL(import.meta.url).search;
await import(cardModule.href);

class ShopMateBetaPanel extends HTMLElement {
  set hass(hass) {
    if (!this.card) {
      this.card = document.createElement('shopmate-app-card');
      this.card.setConfig({title:'ShopMate'});
      this.attachShadow({mode:'open'}).append(this.card);
      this.style.display = 'block';
    }
    this.card.hass = hass;
  }
}

if (!customElements.get('shopmate-beta-panel')) {
  customElements.define('shopmate-beta-panel', ShopMateBetaPanel);
}
