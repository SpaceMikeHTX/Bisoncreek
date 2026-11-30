(() => {
  'use strict';

  const events = window.EVENTS || [];
  const get = id => document.getElementById(id);
  const county = get('county');
  const date = get('date');
  const type = get('type');
  const search = get('search');
  const dialog = get('detailDialog');
  const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => htmlEntities[c]);
  const isDated = event => (event['Event start'] || '').startsWith('2027-');
  const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const formatDay = day => dateFormat.format(new Date(day + 'T12:00:00'));
  let map, markers, boundaries, streets, labels;
  let matching = events;

  for (const name of [...new Set(events.map(event => event.type))].sort()) {
    type.add(new Option(name, name));
  }

  function dateLabel(event) {
    const start = event['Event start'];
    if (!start) return event.isSchoolLead ? 'School lead · no event date' : '2027 date not announced';
    const end = event['Event end'];
    return end ? formatDay(start) + ' – ' + formatDay(end) : formatDay(start);
  }

  function matchesDate(event) {
    const selection = date.value;
    const start = event['Event start'] || '';
    switch (selection) {
      case 'all': return true;
      case 'dated': return isDated(event);
      case 'undated': return !isDated(event);
      case 'prior': return Boolean(start) && start < '2027-01-01';
      default: return Boolean(start) && start <= selection + '-31' && (event['Event end'] || start) >= selection + '-01';
    }
  }

  function boundaryStyle(feature) {
    const highlighted = feature.properties.name === county.value;
    const withinRegion = Boolean(feature.properties.label);
    return {
      color: highlighted ? '#f5c77b' : withinRegion ? '#9ba98d' : '#516354',
      weight: highlighted ? 3 : withinRegion ? 1.3 : .8,
      fillColor: highlighted ? '#5c694d' : withinRegion ? '#445849' : '#2d4035',
      fillOpacity: 1, opacity: 1, interactive: false
    };
  }

  function message(text) {
    const box = get('fallback');
    box.textContent = text;
    box.hidden = !text;
  }

  function updateLabels() {
    if (!labels) return;
    const show = get('mapStyle').value === 'counties' && map.getZoom() >= 7.5;
    if (!show) {
      labels.remove();
      return;
    }
    // Offset county names from nearby community pins as the zoom or filters change.
    const occupied = [];
    markers.eachLayer(marker => {
      const point = map.latLngToLayerPoint(marker.getLatLng());
      const half = marker.options.icon.options.iconSize[0] / 2 + 2;
      occupied.push(L.bounds(point.subtract([half, half]), point.add([half, half])));
    });
    const offsets = [[0,0],[0,-14],[0,14],[18,-10],[-18,-10],[20,10],[-20,10],[0,-26],[0,26],[32,0],[-32,0]];
    labels.eachLayer(label => {
      const point = map.latLngToLayerPoint(label.options.anchorPosition);
      const half = [label.options.labelWidth / 2, 7];
      for (const shift of offsets) {
        const center = point.add(shift);
        const box = L.bounds(center.subtract(half), center.add(half));
        if (!occupied.some(other => box.intersects(other))) {
          label.setLatLng(map.layerPointToLatLng(center));
          occupied.push(box);
          label.setOpacity(1);
          return;
        }
      }
      label.setOpacity(0);
    });
    labels.addTo(map);
  }

  function changeMapStyle() {
    if (!map) return;
    message('');
    if (get('mapStyle').value === 'streets') {
      boundaries.remove();
      streets.addTo(map);
    } else {
      streets.remove();
      boundaries.addTo(map);
    }
    updateLabels();
  }

  function setupMap() {
    if (!window.L) {
      message('The interactive map could not load. All matching leads are available in the list.');
      get('fitMap').disabled = get('mapStyle').disabled = true;
      return;
    }
    map = L.map('map', { scrollWheelZoom: false, zoomSnap: .25, minZoom: 5, maxZoom: 18 }).setView([30.8,-95.46], 8);
    const labelPane = map.createPane('countyNames');
    labelPane.style.zIndex = 450;
    labelPane.style.pointerEvents = 'none';
    boundaries = L.geoJSON(window.COUNTIES, { style: boundaryStyle, interactive: false, attribution: '<a href="https://github.com/plotly/datasets/blob/master/geojson-counties-fips.json">County boundaries</a>' }).addTo(map);
    labels = L.layerGroup();
    for (const feature of window.COUNTIES.features) {
      const {name, label} = feature.properties;
      if (!label) continue;
      const icon = L.divIcon({ className: 'county-label', html: escape(name), iconSize: [110,16], iconAnchor: [55,8] });
      const anchorPosition = L.latLng(label[1],label[0]);
      L.marker(anchorPosition, {icon, anchorPosition, labelWidth: name.length * 7.8 + 4, pane: 'countyNames', interactive: false, keyboard: false}).addTo(labels);
    }
    streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18
    });
    streets.on('tileerror', () => {
      if (map.hasLayer(streets)) message('Some street tiles could not load. Choose County view to see the regional boundaries.');
    });
    streets.on('tileload', () => { if (map.hasLayer(streets)) message(''); });
    markers = L.layerGroup().addTo(map);
    map.on('zoomend', updateLabels);
    get('mapStyle').addEventListener('change', changeMapStyle);
    L.control.scale({ imperial: true, metric: false, position: 'bottomleft' }).addTo(map);
    updateLabels();
  }

  function fitMap() {
    if (!map) return;
    const bounds = L.latLngBounds(matching.filter(event => event.coordinates).map(event => event.coordinates));
    boundaries.eachLayer(layer => {
      const props = layer.feature.properties;
      if ((matching.length === events.length && props.label) || props.name === county.value) bounds.extend(layer.getBounds());
    });
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [22,20], maxZoom: 11, animate: false });
    else map.setView([30.8,-95.46], 8);
  }

  function renderMarkers() {
    if (!map) return;
    markers.clearLayers();
    boundaries.setStyle(boundaryStyle);
    const groups = new Map();
    for (const event of matching) {
      if (!event.coordinates) continue;
      if (!groups.has(event.town)) groups.set(event.town, []);
      groups.get(event.town).push(event);
    }
    for (const [town, leads] of groups) {
      const dated = leads.some(isDated);
      const size = leads.length > 1 ? 28 : 21;
      const icon = L.divIcon({ className: '', html: '<span class="map-marker' + (dated ? ' dated' : '') + '">' + leads.length + '</span>',
        iconSize: [size,size], iconAnchor: [size / 2,size / 2] });
      const name = town + ' · ' + leads.length + (leads.length === 1 ? ' lead' : ' leads');
      const marker = L.marker(leads[0].coordinates, {icon, title: name, alt: name, keyboard: true});
      const links = leads.map(event => '<button class="popup-button" data-detail="' + event.id + '">' + escape(event['Event / opportunity']) + '</button>').join('');
      marker.bindPopup('<h3>' + escape(town) + '</h3><p>Approximate community location</p>' + links, {maxHeight: 230});
      marker.addTo(markers);
      marker.getElement().setAttribute('aria-label', name);
    }
    updateLabels();
  }

  function card(event) {
    const dated = isDated(event);
    return `<button type="button" class="card" data-detail="${event.id}">
      <span class="card-date ${dated ? 'dated' : ''}"><i class="key ${dated ? 'dated' : 'prospect'}" aria-hidden="true"></i>${escape(dateLabel(event))}</span>
      <strong class="card-title">${escape(event['Event / opportunity'])}</strong>
      <span class="card-school">${escape(event['School(s)'])}</span>
      <span class="card-loc">${escape(event.town || 'Location not mapped')} · ${escape(event['County / audience'])} · ${escape(event.type)}</span>
    </button>`;
  }

  function render() {
    const term = search.value.trim().toLowerCase();
    matching = events.filter(event =>
      (county.value === 'all' || event.countyList.includes(county.value)) &&
      (type.value === 'all' || event.type === type.value) && matchesDate(event) &&
      (!term || Object.values(event).some(field => String(field ?? '').toLowerCase().includes(term))));
    get('countAll').textContent = matching.length;
    const plotted = matching.filter(event => event.coordinates).length;
    get('geoCount').textContent = plotted + (plotted === 1 ? ' lead' : ' leads');
    const dated = matching.filter(isDated).length;
    get('summary').textContent = matching.length + (matching.length === 1 ? ' matching lead' : ' matching leads') + ' · ' + dated + ' dated in 2027';
    get('list').innerHTML = matching.length ? matching.map(card).join('') : '<p class="empty">No leads match these filters. Try another county, date, or event type.</p>';
    get('list').scrollTop = 0;
    renderMarkers();
  }

  function detailItem(label, value) {
    return '<div><dt>' + label + '</dt><dd>' + escape(value || 'Not provided') + '</dd></div>';
  }

  function detailSection(label, value) {
    return value ? '<section class="detail-block"><h3>' + label + '</h3><p>' + escape(value) + '</p></section>' : '';
  }

  function sourceLink(label, value) {
    if (!value) return '';
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      return '<a class="source-link" href="' + escape(url.href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    } catch { return ''; }
  }

  function showDetail(id) {
    const event = events.find(item => item.id === Number(id));
    if (!event) return;
    get('detail').innerHTML = `<p class="detail-kicker">${escape(event.type)} · ${escape(event['County / audience'])}</p>
      <h2 id="modalTitle">${escape(event['Event / opportunity'])}</h2><p class="detail-school">${escape(event['School(s)'])}</p>
      <dl class="detail-grid">
        ${detailItem('Date',dateLabel(event))}
        ${detailItem('Date status',event['Date / evidence status'])}
        ${detailItem('Location',event['Venue / location'])}
        ${detailItem('Map location',event.town ? event.town + ' · approximate community center' : 'Online or location unverified')}
        ${detailItem('Participation likelihood',event['Likelihood'])}
        ${detailItem('Subject fit',event['Subject fit'])}
      </dl>
      ${detailSection('Ways SHSU could participate',event['Participation ideas'])}
      ${detailSection('Audience',event['Audience'])}
      ${detailSection('Basis for the estimate',event['Why / basis'])}
      ${detailSection('Event notes',event['Relevant notes / past date'])}
      ${detailSection('Contact',[event.Contact,event.Phone,event.Email].filter(Boolean).join(' · '))}
      <div class="detail-links">${sourceLink('Event source',event['Primary source URL'])}${sourceLink('Additional source',event['Additional source URL'])}</div>`;
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-detail]');
    if (trigger) showDetail(trigger.dataset.detail);
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  get('closeModal').addEventListener('click', () => dialog.close());
  county.addEventListener('change', () => { render(); fitMap(); });
  date.addEventListener('change', render);
  type.addEventListener('change', render);
  search.addEventListener('input', render);
  get('filters').addEventListener('submit', event => event.preventDefault());
  get('filters').addEventListener('reset', event => {
    event.preventDefault();
    county.value = date.value = type.value = 'all';
    search.value = '';
    render();
    fitMap();
  });
  get('fitMap').addEventListener('click', fitMap);
  setupMap();
  render();
  fitMap();
})();
