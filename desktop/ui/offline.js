const q = new URLSearchParams(location.search);
document.getElementById('detail').textContent = q.get('reason') || '';
document.getElementById('retry').onclick = () => { if (q.get('url')) location.href = q.get('url'); };
setTimeout(() => { if (q.get('url')) location.href = q.get('url'); }, 15000);
