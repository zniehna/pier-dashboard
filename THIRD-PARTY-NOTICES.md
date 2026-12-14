# Third-party notices

Pier itself has no npm dependencies. The following third-party material is shipped or loaded at runtime.

| Component | Version | License | How it is used |
|---|---|---|---|
| [SortableJS](https://github.com/SortableJS/Sortable) | see `public/vendor/sortable.min.js` | MIT (`public/vendor/sortable.LICENSE`) | Drag and drop; copied into the repository |
| [Material Design Icons](https://github.com/Templarian/MaterialDesign) (`@mdi/svg`) | 7.4.47 | Apache-2.0 | Icons with the `mdi:` prefix, loaded by the browser from the jsDelivr CDN; not shipped |
| [Dashboard Icons](https://github.com/homarr-labs/dashboard-icons) | latest | Apache-2.0 (the logos themselves belong to their respective owners) | Icons with the `di:` prefix, loaded by the browser from the jsDelivr CDN; not shipped |

The container image is based on [Alpine Linux](https://alpinelinux.org/) and the official
[Node.js](https://nodejs.org/) binary (MIT license); both come with their own license terms.
