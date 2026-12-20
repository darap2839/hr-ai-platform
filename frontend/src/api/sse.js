/**
 * Advanced SSE Client с автоматическим переподключением
 * 
 * Фичи:
 * - Automatic reconnection с exponential backoff
 * - Session resumption по lastEventId
 * - Event filtering по типу
 * - Priority-based обработка
 * - Heartbeat monitoring
 * - Statistics tracking
 * 
 * @example
 * ```javascript
 * const sse = new AdvancedSSEClient('token-xxx');
 * 
 * sse.on('notification_new', (event) => {
 *   console.log('Новое уведомление:', event.data);
 * });
 * 
 * await sse.connect();
 * ```
 */

class AdvancedSSEClient {
  constructor(authToken, options = {}) {
    this.authToken = authToken;
    this.baseUrl = options.baseUrl || '/api/sse/notifications';
    
    // Configuration
    this.config = {
      maxReconnectDelay: 30000,  // 30 секунд
      initialReconnectDelay: 1000,  // 1 секунда
      reconnectMultiplier: 1.5,  // Экспоненциальный рост
      heartbeatTimeout: 30000,  // 30 секунд
      ...options
    };
    
    // State
    this.eventSource = null;
    this.isConnected = false;
    this.lastEventId = null;
    this.reconnectDelay = this.config.initialReconnectDelay;
    this.reconnectAttempts = 0;
    this.listeners = new Map();
    this.heartbeatTimer = null;
    this.stats = {
      connected: 0,
      disconnected: 0,
      messagesReceived: 0,
      errors: 0,
      reconnects: 0
    };
    
    // Handlers
    this.handleMessage = this.handleMessage.bind(this);
    this.handleError = this.handleError.bind(this);
    this.handleOpen = this.handleOpen.bind(this);
  }
  
  /**
   * Подключиться к SSE потоку
   */
  async connect() {
    if (this.eventSource) {
      console.warn('[SSE] Already connected or connecting');
      return;
    }
    
    const controller = new AbortController();
    this.eventSource = { close: () => controller.abort() };
    try {
      const url = new URL(this.baseUrl, window.location.origin);
      if (this.lastEventId) url.searchParams.set('last_event_id', this.lastEventId);
      const token = typeof this.authToken === 'function' ? this.authToken() : this.authToken;
      const response = await fetch(url.toString(), {
        headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error('SSE HTTP ' + response.status);
      if (controller.signal.aborted) return;
      this.handleOpen();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop();
        for (const frame of frames) {
          const lines = frame.split(/\r?\n/);
          const data = lines.filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart());
          if (data.length) this.handleMessage({
            data: data.join('\n'),
            type: lines.find(l => l.startsWith('event:'))?.slice(6).trim(),
            lastEventId: lines.find(l => l.startsWith('id:'))?.slice(3).trim(),
          });
        }
      }
      if (!controller.signal.aborted) this.handleError(new Error('SSE stream closed'));
    } catch (error) {
      if (!controller.signal.aborted) this.handleError(error);
    }
  }

  /** Закрыть поток и отменить ожидающий повтор. */
  disconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
      this.isConnected = false;
      this.clearHeartbeat();
      this.stats.disconnected++;
      console.log('[SSE] Disconnected');
    }
  }
  
  /**
   * Добавить слушатель событий
   */
  on(eventType, callback) {
    if (!this.listeners.has(eventType)) {
      this.listeners.set(eventType, new Set());
    }
    this.listeners.get(eventType).add(callback);
    
    return () => this.off(eventType, callback);
  }
  
  /**
   * Удалить слушатель событий
   */
  off(eventType, callback) {
    if (this.listeners.has(eventType)) {
      this.listeners.get(eventType).delete(callback);
    }
  }
  
  /**
   * Обработка входящего сообщения
   */
  handleMessage(event) {
    // Update last event ID for session resumption
    if (event.lastEventId) {
      this.lastEventId = event.lastEventId;
    }
    
    // Parse data
    let data;
    try {
      data = JSON.parse(event.data);
    } catch (e) {
      console.error('[SSE] Failed to parse event data:', event.data);
      return;
    }
    
    // Update stats
    this.stats.messagesReceived++;
    
    // Handle heartbeat
    if (event.type === 'heartbeat' || data.type === 'heartbeat') {
      this.resetHeartbeat();
      return;
    }
    
    // Get event type
    const eventType = event.type || data.type || 'message';
    
    // Call listeners
    if (this.listeners.has(eventType)) {
      this.listeners.get(eventType).forEach(callback => {
        try {
          callback({
            id: event.lastEventId,
            type: eventType,
            data: data,
            priority: event.priority || 'normal',
            timestamp: event.timestamp || new Date().toISOString()
          });
        } catch (error) {
          console.error('[SSE] Listener error:', error);
        }
      });
    }
    
    // Call generic message listener
    if (this.listeners.has('message')) {
      this.listeners.get('message').forEach(callback => {
        callback({
          id: event.lastEventId,
          type: eventType,
          data: data,
          priority: event.priority || 'normal'
        });
      });
    }
  }
  
  /**
   * Обработка ошибки
   */
  handleError(error) {
    this.stats.errors++;
    console.error('[SSE] Error:', error);
    
    this.clearHeartbeat();
    if (!this.eventSource) return;
    this.eventSource.close();
    this.eventSource = null;
    this.isConnected = false;
    
    // Schedule reconnect with exponential backoff
    this.scheduleReconnect();
  }
  
  /**
   * Обработка успешного подключения
   */
  handleOpen() {
    this.isConnected = true;
    this.reconnectAttempts = 0;
    this.reconnectDelay = this.config.initialReconnectDelay;
    this.stats.connected++;
    this.resetHeartbeat();
    console.log('[SSE] Connected');
  }
  
  /**
   * Планировать переподключение с exponential backoff
   */
  scheduleReconnect() {
    // Stop any existing reconnect timer
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    
    // Calculate delay with exponential backoff
    const delay = Math.min(
      this.reconnectDelay,
      this.config.maxReconnectDelay
    );
    
    this.reconnectAttempts++;
    this.reconnectDelay *= this.config.reconnectMultiplier;
    
    console.log(`[SSE] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.stats.reconnects++;
      this.connect();
    }, delay);
  }
  
  /**
   * Setup heartbeat monitoring
   */
  resetHeartbeat() {
    this.clearHeartbeat();
    
    this.heartbeatTimer = setTimeout(() => {
      console.warn('[SSE] Heartbeat timeout, reconnecting...');
      this.stats.disconnected++;
      this.eventSource?.close();
      this.eventSource = null;
      this.isConnected = false;
      this.scheduleReconnect();
    }, this.config.heartbeatTimeout);
  }
  
  /**
   * Clear heartbeat timer
   */
  clearHeartbeat() {
    if (this.heartbeatTimer) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
  
  /**
   * Get connection statistics
   */
  getStats() {
    return {
      ...this.stats,
      isConnected: this.isConnected,
      lastEventId: this.lastEventId,
      reconnectAttempts: this.reconnectAttempts
    };
  }
  
  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = {
      connected: 0,
      disconnected: 0,
      messagesReceived: 0,
      errors: 0,
      reconnects: 0
    };
  }
}

// Export as module
export default AdvancedSSEClient;
