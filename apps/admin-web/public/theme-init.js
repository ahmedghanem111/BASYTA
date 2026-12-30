try {
  if (localStorage.getItem('basyta-admin-theme') === 'dark') {
    document.documentElement.dataset.theme = 'dark';
  }
} catch {
  document.documentElement.dataset.theme = 'light';
}
