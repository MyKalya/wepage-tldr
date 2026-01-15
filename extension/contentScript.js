// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'extractText') {
    let text = '';
    
    // Prefer article or main element, fallback to body
    const article = document.querySelector('article');
    const main = document.querySelector('main');
    
    if (article) {
      text = article.innerText;
    } else if (main) {
      text = main.innerText;
    } else {
      text = document.body.innerText;
    }
    
    // Clean whitespace: replace multiple spaces/newlines with single space
    text = text.replace(/\s+/g, ' ').trim();
    
    // Cap at 12000 characters
    if (text.length > 12000) {
      text = text.substring(0, 12000);
    }
    
    sendResponse({ text: text });
    return true; // Required for async sendResponse
  }
});
