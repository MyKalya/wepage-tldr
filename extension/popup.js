document.addEventListener('DOMContentLoaded', function() {
  const summarizeBtn = document.getElementById('summarizeBtn');
  const backendUrlInput = document.getElementById('backendUrl');
  const errorDiv = document.getElementById('error');
  const loadingDiv = document.getElementById('loading');
  const resultsDiv = document.getElementById('results');
  const settingsToggle = document.getElementById('settingsToggle');
  const settingsGroup = document.getElementById('settingsGroup');
  
  // Load backend URL from storage
  chrome.storage.local.get(['backendUrl'], function(result) {
    if (result.backendUrl) {
      backendUrlInput.value = result.backendUrl;
    }
  });
  
  // Save backend URL to storage when changed
  backendUrlInput.addEventListener('change', function() {
    chrome.storage.local.set({ backendUrl: backendUrlInput.value });
  });
  
  // Toggle settings visibility
  settingsToggle.addEventListener('click', function(e) {
    e.preventDefault();
    if (settingsGroup.style.display === 'none') {
      settingsGroup.style.display = 'block';
    } else {
      settingsGroup.style.display = 'none';
    }
  });
  
  function showError(message) {
    errorDiv.textContent = message;
    errorDiv.classList.add('show');
    resultsDiv.classList.remove('show');
    loadingDiv.style.display = 'none';
  }
  
  function hideError() {
    errorDiv.classList.remove('show');
  }
  
  function renderResults(data) {
    // TLDR
    document.getElementById('tldr').textContent = data.tldr || 'Not enough info';
    
    // Key points
    const keyPointsList = document.getElementById('keyPoints');
    keyPointsList.innerHTML = '';
    if (data.key_points && data.key_points.length > 0) {
      data.key_points.forEach(point => {
        const li = document.createElement('li');
        li.textContent = point;
        keyPointsList.appendChild(li);
      });
    } else {
      const li = document.createElement('li');
      li.textContent = 'Not enough info';
      keyPointsList.appendChild(li);
    }
    
    // Why it matters
    const whyItMattersList = document.getElementById('whyItMatters');
    whyItMattersList.innerHTML = '';
    if (data.why_it_matters && data.why_it_matters.length > 0) {
      data.why_it_matters.forEach(point => {
        const li = document.createElement('li');
        li.textContent = point;
        whyItMattersList.appendChild(li);
      });
    } else {
      const li = document.createElement('li');
      li.textContent = 'Not enough info';
      whyItMattersList.appendChild(li);
    }
    
    // What to expect
    const whatToExpectList = document.getElementById('whatToExpect');
    whatToExpectList.innerHTML = '';
    const expect = data.what_to_expect || {};
    const weekLi = document.createElement('li');
    weekLi.textContent = `1 week: ${expect['1_week'] || 'Not enough info'}`;
    whatToExpectList.appendChild(weekLi);
    
    const monthLi = document.createElement('li');
    monthLi.textContent = `1 month: ${expect['1_month'] || 'Not enough info'}`;
    whatToExpectList.appendChild(monthLi);
    
    const yearLi = document.createElement('li');
    yearLi.textContent = `1 year: ${expect['1_year'] || 'Not enough info'}`;
    whatToExpectList.appendChild(yearLi);
    
    resultsDiv.classList.add('show');
    loadingDiv.classList.remove('show');
  }
  
  summarizeBtn.addEventListener('click', async function() {
    hideError();
    resultsDiv.classList.remove('show');
    loadingDiv.classList.add('show');
    summarizeBtn.disabled = true;
    
    try {
      // Query the active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      
      // Check if this is a Chrome internal page
      if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://'))) {
        showError("Can't read this page. Open a normal webpage (not Chrome pages), refresh it, then try again.");
        summarizeBtn.disabled = false;
        loadingDiv.classList.remove('show');
        return;
      }
      
      // Send message to content script to extract text
      chrome.tabs.sendMessage(tab.id, { action: 'extractText' }, async (response) => {
        if (chrome.runtime.lastError) {
          const errorMessage = chrome.runtime.lastError.message;
          // Handle "Receiving end does not exist" error gracefully
          if (errorMessage.includes('Receiving end does not exist')) {
            showError("Can't read this page. Open a normal webpage (not Chrome pages), refresh it, then try again.");
          } else {
            showError('Error: ' + errorMessage);
          }
          summarizeBtn.disabled = false;
          loadingDiv.classList.remove('show');
          return;
        }
        
        if (!response || !response.text) {
          showError('No text extracted from page');
          summarizeBtn.disabled = false;
          loadingDiv.classList.remove('show');
          return;
        }
        
        // Get backend URL
        const backendUrl = backendUrlInput.value.trim() || 'http://localhost:8787';
        const summarizeUrl = `${backendUrl}/summarize`;
        
        try {
          // POST to backend
          const fetchResponse = await fetch(summarizeUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ text: response.text })
          });
          
          if (!fetchResponse.ok) {
            const errorData = await fetchResponse.json().catch(() => ({ error: 'Unknown error' }));
            showError(`Backend error: ${errorData.error || fetchResponse.statusText}`);
            summarizeBtn.disabled = false;
            loadingDiv.classList.remove('show');
            return;
          }
          
          const data = await fetchResponse.json();
          renderResults(data);
          summarizeBtn.disabled = false;
          
        } catch (fetchError) {
          console.error('Fetch error:', fetchError);
          showError(`Network error: ${fetchError.message}. Make sure the backend is running at ${backendUrl}`);
          summarizeBtn.disabled = false;
          loadingDiv.classList.remove('show');
        }
      });
    } catch (error) {
      console.error('Error:', error);
      showError('Error: ' + error.message);
      summarizeBtn.disabled = false;
      loadingDiv.classList.remove('show');
    }
  });
});
