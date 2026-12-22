document.addEventListener('DOMContentLoaded', () => {
  // Automatically reads live embed settings, or falls back to local testing
  const embedConfig = window.MIRA_EMBED_CONFIG || {};
  const CONFIG = {
    apiUrl: embedConfig.apiUrl
      ? `${embedConfig.apiUrl.replace(/\/$/, '')}/api/chat`
      : 'https://ai-bot-75yx.onrender.com/api/chat',
    trackWhatsappUrl: embedConfig.apiUrl
      ? `${embedConfig.apiUrl.replace(/\/$/, '')}/api/track-whatsapp`
      : 'https://ai-bot-75yx.onrender.com/api/track-whatsapp',
    clientId: embedConfig.clientId || 'mira-fashion',
    storeName: 'Mira Fashion',
    whatsappNumber: '96560454629' // Digits only, with country code
  };

  const miraBtn = document.getElementById('mira-button');
  const miraChat = document.getElementById('mira-chat');
  const closeChat = document.getElementById('close-chat');
  const chatMessages = document.getElementById('chat-messages');
  const userInput = document.getElementById('user-input');
  const sendBtn = document.getElementById('send-button');
  const langToggle = document.getElementById('lang-toggle');
  const whatsappBtn = document.getElementById('whatsapp-btn');

  let currentLang = 'en';
  let lastUserMessage = '';
  const chatHistory = [];

  // Open / Close Chat Window
  miraBtn.addEventListener('click', () => {
    miraChat.classList.toggle('hidden');
    if (!miraChat.classList.contains('hidden')) {
      userInput.focus();
    }
  });

  closeChat.addEventListener('click', () => {
    miraChat.classList.add('hidden');
  });

  // Language Toggle (EN <-> AR with RTL support)
  langToggle.addEventListener('click', () => {
    currentLang = currentLang === 'en' ? 'ar' : 'en';
    miraChat.setAttribute('dir', currentLang === 'ar' ? 'rtl' : 'ltr');
    langToggle.textContent = currentLang === 'en' ? 'عربي' : 'EN';
    userInput.placeholder =
      currentLang === 'en' ? 'Ask Mira anything...' : 'اسأل ميرا أي شيء...';
    if (whatsappBtn) {
      whatsappBtn.querySelector('span').textContent =
        currentLang === 'en'
          ? 'Order / Inquire on WhatsApp'
          : 'اطلب أو استفسر عبر واتساب';
    }
  });

  // Append Message Bubble
  function addMessage(text, sender = 'bot') {
    const msg = document.createElement('div');
    msg.className = sender === 'user' ? 'user-message' : 'bot-message';
    msg.textContent = text;
    chatMessages.appendChild(msg);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return msg;
  }

  // Send Message to Node.js / Gemini Backend
  async function handleSend(overrideText) {
    const text = (overrideText ?? userInput.value).trim();
    if (!text) return;

    lastUserMessage = text;
    addMessage(text, 'user');
    userInput.value = '';
    userInput.disabled = true;
    sendBtn.disabled = true;

    const typing = addMessage('...', 'bot');

    try {
      const res = await fetch(CONFIG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          lang: currentLang,
          history: chatHistory,
          clientId: CONFIG.clientId
        })
      });

      const data = await res.json();
      typing.remove();

      if (!res.ok) {
        addMessage(
          data.error ||
            (currentLang === 'en'
              ? 'Sorry, something went wrong. Please try again.'
              : 'عذراً، حدث خطأ ما. يرجى المحاولة مرة أخرى.'),
          'bot'
        );
      } else {
        const replyText = data.reply || '...';
        addMessage(replyText, 'bot');
        chatHistory.push({ role: 'user', text });
        chatHistory.push({ role: 'bot', text: replyText });
      }
    } catch (err) {
      typing.remove();
      addMessage(
        currentLang === 'en'
          ? 'Could not reach Mira server. Make sure backend/server.js is running.'
          : 'تعذر الاتصال بخادم ميرا. تأكد من تشغيل الخادم.',
        'bot'
      );
    } finally {
      userInput.disabled = false;
      sendBtn.disabled = false;
      userInput.focus();
    }
  }

  // One-Click WhatsApp Order Handoff + Analytics Tracking
  if (whatsappBtn) {
    whatsappBtn.addEventListener('click', () => {
      // Track click in background (don't block opening WhatsApp)
      fetch(CONFIG.trackWhatsappUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: CONFIG.clientId })
      }).catch(() => {});

      const inquiry = lastUserMessage
        ? `Hello ${CONFIG.storeName}, I was chatting with Mira AI about: "${lastUserMessage}". Could you help me order?`
        : `Hello ${CONFIG.storeName}, I would like to inquire about your collection.`;

      const url = `https://wa.me/${CONFIG.whatsappNumber}?text=${encodeURIComponent(inquiry)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  // Button click & Enter key
  sendBtn.addEventListener('click', () => handleSend());
  userInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSend();
  });

  // Quick Reply Chips
  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      handleSend(chip.dataset.msg || chip.textContent);
    });
  });
});