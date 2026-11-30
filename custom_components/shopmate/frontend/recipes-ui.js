const copy = {
  en: {
    search: 'Search recipes', add: 'Add a recipe', edit: 'Edit', remove: 'Remove',
    favorite: 'Favorite', name: 'Recipe name', category: 'Category', description: 'Method',
    servings: 'Servings', minutes: 'Preparation time (minutes)', ingredient: 'Ingredient',
    quantity: 'Quantity', unit: 'Unit', addIngredient: 'Add ingredient', save: 'Save',
    cancel: 'Cancel', stock: 'Check stock', available: 'Available', missing: 'Missing',
    choose: 'Choose a store', queue: 'Add missing ingredients', consume: 'Confirm use of stock',
    plan: 'Meal plan', date: 'Date', schedule: 'Plan this meal', photo: 'Recipe photo',
    empty: 'No recipes yet.', error: 'Could not complete the action. Refresh and try again.',
    saved: 'Saved.', confirmRemove: 'Remove this recipe?', confirmUse: 'Deduct these ingredients from shared stock?',
  },
  pl: {
    search: 'Szukaj przepisów', add: 'Dodaj przepis', edit: 'Edytuj', remove: 'Usuń',
    favorite: 'Ulubiony', name: 'Nazwa przepisu', category: 'Kategoria', description: 'Przygotowanie',
    servings: 'Porcje', minutes: 'Czas przygotowania (minuty)', ingredient: 'Składnik',
    quantity: 'Ilość', unit: 'Jednostka', addIngredient: 'Dodaj składnik', save: 'Zapisz',
    cancel: 'Anuluj', stock: 'Sprawdź zapasy', available: 'Mamy', missing: 'Brakuje',
    choose: 'Wybierz sklep', queue: 'Dodaj brakujące składniki', consume: 'Potwierdź zużycie',
    plan: 'Plan posiłków', date: 'Data', schedule: 'Zaplanuj posiłek', photo: 'Zdjęcie przepisu',
    empty: 'Nie ma jeszcze przepisów.', error: 'Operacja się nie powiodła. Odśwież i spróbuj ponownie.',
    saved: 'Zapisano.', confirmRemove: 'Usunąć ten przepis?', confirmUse: 'Odjąć te składniki ze wspólnych zapasów?',
  },
};

function node(tag, content = '', attributes = {}) {
  const element = document.createElement(tag);
  element.textContent = content;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function button(title, handler, primary = false) {
  const control = node('button', title, {type: 'button', class: primary ? 'btn primary' : 'btn'});
  control.addEventListener('click', handler);
  return control;
}

function labelled(container, title, input) {
  const label = node('label', title);
  label.append(input);
  container.append(label);
  return input;
}

function select(options, value) {
  const element = node('select');
  for (const [id, title] of options) element.append(node('option', title, {value: id}));
  element.value = value;
  return element;
}

function number(value, minimum, maximum, step = 1) {
  const input = node('input', '', {type: 'number', min: minimum, max: maximum, step, required: ''});
  input.value = value;
  return input;
}

export async function mountRecipes(host, {callWS, language, stores, products, encodeImage, refreshInventory, refreshStores}) {
  const t = copy[language] || copy.en;
  const units = [['pcs', language === 'pl' ? 'szt.' : 'pcs'], ['packs', language === 'pl' ? 'opak.' : 'packs'],
    ...['g', 'kg', 'ml', 'l'].map(unit => [unit, unit])];
  const unitName = value => units.find(([unit]) => unit === value)?.[1] || value;
  const request = (operation, payload = {}) => callWS({type: 'shopmate/recipes/' + operation, ...payload});
  const search = node('input', '', {type: 'search', 'aria-label': t.search, placeholder: t.search});
  const status = node('p', '', {role: 'status', class: 'notice'});
  const results = node('div', '', {class: 'grid'});
  const planned = node('section');
  const dialog = node('dialog');
  let state = {recipes: {}, meals: {}};
  let pending = false;
  let failedRequest;

  const execute = async (work, feedback = status) => {
    if (pending) return;
    pending = true;
    feedback.textContent = '';
    try { await work(); }
    catch (error) { feedback.textContent = t.error + ' [' + (error?.message || error?.code || String(error)) + ']'; }
    finally { pending = false; }
  };

  function present(title) {
    if (dialog.open) dialog.close();
    const heading = node('h2', title, {id: 'shopmate-recipe-title'});
    const content = node('div');
    const feedback = node('p', '', {role: 'status', class: 'notice'});
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.replaceChildren(heading, content, feedback, button(t.cancel, () => dialog.close()));
    dialog.showModal();
    return {content, feedback};
  }

  function editor(recipe = {}, id = '') {
    const {content, feedback} = present(id ? t.edit : t.add);
    const form = node('form');
    content.append(form);
    const title = labelled(form, t.name, node('input', '', {required: '', maxlength: 200, value: recipe.name || ''}));
    const category = labelled(form, t.category, node('input', '', {maxlength: 100, value: recipe.category || ''}));
    const description = labelled(form, t.description, node('textarea', recipe.description || '', {maxlength: 10000}));
    const servings = labelled(form, t.servings, number(recipe.servings || 2, 1, 500));
    const minutes = labelled(form, t.minutes, number(recipe.minutes || 0, 0, 10080));
    const photo = labelled(form, t.photo, node('input', '', {type: 'file', accept: 'image/*'}));
    const ingredients = node('section');
    form.append(ingredients);
    const rows = [];
    const add = (entry = {}) => {
      const row = node('div', '', {class: 'row'});
      const name = labelled(row, t.ingredient, node('input', '', {required: '', maxlength: 200, value: entry.name || ''}));
      const quantity = labelled(row, t.quantity, number(entry.quantity || 1, .001, 1000000, .001));
      const unit = labelled(row, t.unit, select(units, entry.unit || 'pcs'));
      const item = {name, quantity, unit, original: entry};
      row.append(button(t.remove, () => { rows.splice(rows.indexOf(item), 1); row.remove(); }));
      ingredients.append(row);
      rows.push(item);
    };
    (recipe.ingredients || [{}]).forEach(add);
    form.append(button(t.addIngredient, () => add()), node('button', t.save, {class: 'btn primary'}));
    form.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      void execute(async () => {
        const data = rows.map(row => {
          const name = row.name.value.trim();
          const product = products.find(item => item.name.toLowerCase() === name.toLowerCase());
          return {name, quantity: row.quantity.value, unit: row.unit.value,
            product: product?.id || (row.original.name === name ? row.original.product : '') || ''};
        });
        state = await request('update', {action: 'save', data: {
          id, revision: recipe.revision, name: title.value, category: category.value,
          description: description.value, servings: servings.value, minutes: minutes.value,
          photo: photo.files[0] ? await encodeImage(photo.files[0]) : recipe.photo || '',
          favorite: recipe.favorite || false, ingredients: data,
        }});
        dialog.close();
        status.textContent = t.saved;
        render();
      }, feedback);
    });
  }

  function details(id, recipe) {
    const {content, feedback} = present(recipe.name);
    content.append(node('p', recipe.description || ''));
    const servings = labelled(content, t.servings, number(recipe.servings, 1, 500));
    const breakdown = node('div');
    const actions = node('div', '', {class: 'actions'});
    content.append(button(t.stock, () => void execute(check, feedback), true), breakdown, actions);
    const plannedDate = labelled(content, t.date, node('input', '', {type: 'date'}));
    content.append(button(t.schedule, () => void execute(async () => {
      state = await request('update', {action: 'meal_add', data: {id, date: plannedDate.value, servings: Number(servings.value)}});
      feedback.textContent = t.saved;
      render();
    }, feedback)));
    servings.addEventListener('input', () => { breakdown.replaceChildren(); actions.replaceChildren(); });
    async function check() {
      if (!servings.reportValidity()) return;
      const count = Number(servings.value);
      const preview = await request('stock', {recipe_id: id, servings: count});
      if (Number(servings.value) !== count) return;
      const missing = preview.ingredients.some(ingredient => ingredient.missing > 0);
      breakdown.replaceChildren(...preview.ingredients.map(ingredient => node('p',
        ingredient.name + ' · ' + t.available + ' ' + ingredient.available + ' ' + unitName(ingredient.unit) +
        ' · ' + t.missing + ' ' + ingredient.missing + ' ' + unitName(ingredient.unit))));
      actions.replaceChildren();
      const store = select([['', t.choose], ...Object.entries(stores).map(([key, value]) => [key, value.name])], '');
      const confirm = async kind => {
        const target = kind === 'queue_missing' ? store.value : '';
        if (kind === 'queue_missing' && !target) { feedback.textContent = t.choose; return; }
        const identity = [kind, id, count, target, preview.revision, preview.recipe_revision].join(':');
        const operation = failedRequest?.identity === identity ? failedRequest.operation : crypto.randomUUID().replaceAll('-', '');
        failedRequest = {identity, operation};
        await request(kind, {recipe_id: id, servings: count, operation, ...(target ? {store: target} : {}),
          inventory_revision: preview.revision, recipe_revision: preview.recipe_revision});
        failedRequest = undefined;
        if (target) await refreshStores();
        else await refreshInventory();
        actions.replaceChildren();
        feedback.textContent = t.saved;
      };
      if (missing) {
        actions.append(store, button(t.queue, () => void execute(() => confirm('queue_missing'), feedback), true));
      } else {
        actions.append(button(t.consume, () => {
          const confirmation = node('p', t.confirmUse);
          actions.replaceChildren(confirmation, button(t.consume, () => void execute(() => confirm('stock'), feedback), true));
        }, true));
      }
    }
    void execute(check, feedback);
  }

  function render() {
    const query = search.value.trim().toLocaleLowerCase(language);
    const matches = Object.entries(state.recipes)
      .filter(([, recipe]) => [recipe.name, recipe.category].join(' ').toLocaleLowerCase(language).includes(query))
      .sort(([, first], [, second]) => Number(second.favorite) - Number(first.favorite) || first.name.localeCompare(second.name, language));
    results.replaceChildren();
    if (!matches.length) results.append(node('p', t.empty, {class: 'empty'}));
    for (const [id, recipe] of matches) {
      const tile = node('article', '', {class: 'tile'});
      if (recipe.photo && /^[A-Za-z0-9+/=]+$/.test(recipe.photo)) {
        const art = node('div', '', {class: 'art'});
        art.append(node('img', '', {src: 'data:image/' + (recipe.photo.startsWith('iVBOR') ? 'png' : 'jpeg') + ';base64,' + recipe.photo, alt: ''}));
        tile.append(art);
      }
      const body = node('div', '', {class: 'body'});
      const favorite = button(t.favorite, () => void execute(async () => {
        state = await request('update', {action: 'favorite', data: {id}});
        render();
      }));
      favorite.setAttribute('aria-pressed', String(recipe.favorite));
      body.append(node('h3', recipe.name), node('small', [recipe.category, recipe.minutes + ' min'].filter(Boolean).join(' · ')),
        button(t.stock, () => details(id, recipe), true), favorite, button(t.edit, () => editor(recipe, id)),
        button(t.remove, () => {
          const {content, feedback} = present(t.confirmRemove);
          content.append(button(t.remove, () => void execute(async () => {
            state = await request('update', {action: 'remove', data: {id}});
            dialog.close();
            render();
          }, feedback)));
        }));
      tile.append(body);
      results.append(tile);
    }
    planned.replaceChildren(node('h2', t.plan));
    const meals = Object.entries(state.meals).sort(([, a], [, b]) => a.date.localeCompare(b.date));
    for (const [id, meal] of meals) {
      const recipe = state.recipes[meal.recipe];
      if (!recipe) continue;
      const row = node('div', '', {class: 'row'});
      row.append(node('span', meal.date + ' · ' + recipe.name + ' · ' + t.servings + ' ' + meal.servings),
        button(t.remove, () => void execute(async () => {
          state = await request('update', {action: 'meal_remove', data: {id}});
          render();
        })));
      planned.append(row);
    }
  }

  host.replaceChildren(search, button(t.add, () => editor(), true), status, results, planned, dialog);
  search.addEventListener('input', render);
  await execute(async () => { state = await request('get'); render(); });
}
