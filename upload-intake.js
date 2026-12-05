/**
 * CSS public upload/enquiry form — integration helper for the separate
 * jfielderon/CSS-UK repository.
 *
 * This file is NOT part of the CSS Intelligence Next.js app. It is a patch
 * artefact for the public website repository. It contains no secrets: the
 * Turnstile SITE key is public and must be supplied by the CSS-UK build.
 *
 * Contract with the intake API:
 *   POST https://css-intelligence.vercel.app/api/intake
 *   - multipart/form-data
 *   - allowed origins: https://css-uk.vercel.app, https://cssuk.co.uk,
 *     https://www.cssuk.co.uk
 *   - Turnstile action: css_public_intake
 *   - Idempotency-Key header, stable for retries of the same submission
 *
 * An enquiry is valid with no documents. Files are optional, capped at 3
 * PDF/JPEG/PNG files of 4 MB each.
 */
;(function () {
  'use strict'

  var MAX_FILES = 3
  var MAX_FILE_BYTES = 4000000
  var MAX_TOTAL_BYTES = 4200000
  var ALLOWED_MIME = ['application/pdf', 'image/jpeg', 'image/png']

  var form = document.getElementById('css-intake-form')
  if (!form) return

  var endpoint =
    form.getAttribute('data-endpoint') || 'https://css-intelligence.vercel.app/api/intake'
  var siteKey = form.getAttribute('data-turnstile-sitekey') || ''
  var status = document.getElementById('css-intake-status')
  var progress = document.getElementById('css-intake-progress')
  var submit = form.querySelector('[type="submit"]')
  var turnstileContainer = document.getElementById('css-turnstile-widget')
  var idempotencyStorageKey = 'css-intake-idempotency-key'
  var retryKey = null
  var widgetId = null
  var turnstileToken = ''
  var waitingForToken = false
  var inFlight = false
  var verificationTimer = null

  function releaseVerification(message) {
    if (verificationTimer !== null) window.clearTimeout(verificationTimer)
    verificationTimer = null
    waitingForToken = false
    turnstileToken = ''
    if (submit) submit.disabled = false
    if (message) setStatus(message, 'error')
  }

  function resetVerification() {
    turnstileToken = ''
    if (window.turnstile && widgetId !== null) {
      try { window.turnstile.reset(widgetId) } catch (error) { /* retry will verify again */ }
    }
  }

  function setStatus(message, kind) {
    if (!status) return
    status.textContent = message
    status.setAttribute('data-kind', kind || 'info')
    status.hidden = !message
  }

  function setProgress(percent) {
    if (!progress) return
    progress.hidden = percent === null
    if (percent !== null) {
      progress.value = Math.max(0, Math.min(100, percent))
    }
  }

  function idempotencyKey() {
    var existing = null
    try {
      existing = window.sessionStorage.getItem(idempotencyStorageKey)
    } catch (error) {
      existing = null
    }
    if (existing || retryKey) return existing || retryKey
    var key =
      window.crypto && window.crypto.randomUUID
        ? window.crypto.randomUUID()
        : String(Date.now()) +
          '-' +
          Math.random().toString(36).slice(2) +
          Math.random().toString(36).slice(2)
    try {
      window.sessionStorage.setItem(idempotencyStorageKey, key)
    } catch (error) {
      /* sessionStorage can be unavailable; the key still works for this attempt */
    }
    retryKey = key
    return key
  }

  function clearIdempotencyKey() {
    retryKey = null
    try {
      window.sessionStorage.removeItem(idempotencyStorageKey)
    } catch (error) {
      /* no-op */
    }
  }

  function files() {
    var input = form.querySelector('input[type="file"]')
    return input && input.files ? Array.prototype.slice.call(input.files) : []
  }

  function validate(filesSelected) {
    if (filesSelected.length > MAX_FILES) {
      return 'Upload no more than ' + MAX_FILES + ' documents, or leave the document field blank.'
    }
    var total = 0
    for (var i = 0; i < filesSelected.length; i += 1) {
      var file = filesSelected[i]
      if (ALLOWED_MIME.indexOf(file.type) === -1) {
        return 'Only PDF, JPEG and PNG documents are accepted. Remove other files or leave the field blank.'
      }
      if (file.size <= 0) return 'One of the selected documents is empty.'
      if (file.size > MAX_FILE_BYTES) {
        return 'Each document must be 4 MB or smaller.'
      }
      total += file.size
    }
    if (total > MAX_TOTAL_BYTES) {
      return 'The documents together are too large. Upload fewer or smaller files.'
    }
    var consent = form.querySelector('[name="consent"]')
    if (consent && !consent.checked) return 'Please confirm you have read the privacy notice.'
    return ''
  }

  function loadTurnstile() {
    if (!siteKey) {
      // Fail closed: no widget means no submission.
      setStatus(
        'Submissions are temporarily unavailable because the verification key is missing. Please contact CSS.',
        'error',
      )
      if (submit) submit.disabled = true
      return
    }

    var script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.defer = true
    script.onload = function () {
      if (!window.turnstile || !turnstileContainer) return
      widgetId = window.turnstile.render(turnstileContainer, {
        sitekey: siteKey,
        execution: 'execute',
        action: 'css_public_intake',
        callback: function (token) {
          if (!waitingForToken || !token) return
          if (verificationTimer !== null) window.clearTimeout(verificationTimer)
          verificationTimer = null
          waitingForToken = false
          turnstileToken = token
          void send()
        },
        'error-callback': function () {
          releaseVerification('Verification could not be completed. Please retry.')
        },
        'expired-callback': function () {
          if (waitingForToken) releaseVerification('Verification expired. Please retry.')
          else turnstileToken = ''
        },
        'timeout-callback': function () {
          releaseVerification('Verification timed out. Please retry.')
        },
      })
    }
    script.onerror = function () {
      setStatus('Verification could not be loaded. Please retry.', 'error')
      if (submit) submit.disabled = false
    }
    document.head.appendChild(script)
  }

  function buildFormData(filesSelected) {
    var data = new FormData()
    var fields = [
      'contact_name',
      'contact_email',
      'contact_phone',
      'company_name',
      'company_number',
      'trading_name',
      'sites_count',
      'message',
      'privacy_version',
    ]
    for (var i = 0; i < fields.length; i += 1) {
      var field = form.querySelector('[name="' + fields[i] + '"]')
      if (field && field.value) data.append(fields[i], field.value)
    }

    var services = form.querySelectorAll('[name="services"]')
    for (var s = 0; s < services.length; s += 1) {
      if (services[s].checked) data.append('services', services[s].value)
    }

    var consent = form.querySelector('[name="consent"]')
    if (consent && consent.checked) data.append('consent', 'true')

    var honeypot = form.querySelector('[name="website"]')
    if (honeypot && honeypot.value) data.append('website', honeypot.value)

    data.append('file_count', String(filesSelected.length))
    for (var f = 0; f < filesSelected.length; f += 1) {
      data.append('files', filesSelected[f], filesSelected[f].name)
    }

    if (turnstileToken) data.append('cf-turnstile-response', turnstileToken)
    return data
  }

  function parseResponse(xhr) {
    try {
      return JSON.parse(xhr.responseText || '{}')
    } catch (error) {
      return {}
    }
  }

  function send() {
    if (inFlight) return
    inFlight = true
    if (submit) {
      submit.disabled = true
      submit.setAttribute('aria-busy', 'true')
    }
    setStatus('Sending your enquiry…', 'info')
    setProgress(0)

    var xhr = new XMLHttpRequest()
    xhr.open('POST', endpoint, true)
    xhr.withCredentials = false
    xhr.timeout = 60000
    xhr.setRequestHeader('Idempotency-Key', idempotencyKey())

    xhr.upload.onprogress = function (event) {
      if (event.lengthComputable) {
        setProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    function transportFailure() {
      inFlight = false
      resetVerification()
      if (submit) {
        submit.disabled = false
        submit.removeAttribute('aria-busy')
      }
      setProgress(null)
      setStatus(
        'The enquiry could not be sent. Check your connection and retry; the same submission will be resumed.',
        'error',
      )
    }

    xhr.onerror = transportFailure
    xhr.ontimeout = transportFailure
    xhr.onabort = transportFailure

    xhr.onload = function () {
      inFlight = false
      if (submit) {
        submit.disabled = false
        submit.removeAttribute('aria-busy')
      }
      setProgress(null)

      resetVerification()
      var payload = parseResponse(xhr)

      if (xhr.status >= 200 && xhr.status < 300 && payload.status === 'received' && payload.reference) {
        clearIdempotencyKey()
        form.reset()
        turnstileToken = ''
        setStatus(
          'Received. Your reference is ' +
            payload.reference +
            '. CSS will review your enquiry and contact you. This reference is not confirmation of any service or contract.',
          'success',
        )
        return
      }

      if (xhr.status === 409 && payload.code === 'idempotency_payload_mismatch') {
        clearIdempotencyKey()
        setStatus('This enquiry changed while retrying. Please submit the form again.', 'error')
        return
      }

      if (payload.retryable === true) {
        setStatus(
          (payload.message || 'The enquiry could not be completed.') +
            ' Your details were not confirmed. Please retry; the same submission will be resumed.',
          'error',
        )
        return
      }

      setStatus(
        payload.message || 'The enquiry could not be accepted. Please check the form and retry.',
        'error',
      )
    }

    try {
      var body = buildFormData(files())
      turnstileToken = ''
      xhr.send(body)
    } catch (error) {
      inFlight = false
      if (submit) {
        submit.disabled = false
        submit.removeAttribute('aria-busy')
      }
      setProgress(null)
      resetVerification()
      setStatus('The enquiry could not be sent. Please retry.', 'error')
    }
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault()
    if (inFlight || waitingForToken || !form.reportValidity()) return

    var selected = files()
    var problem = validate(selected)
    if (problem) {
      setStatus(problem, 'error')
      return
    }

    if (!turnstileToken) {
      if (widgetId === null || !window.turnstile) {
        setStatus('Verification is still loading. Please retry in a moment.', 'error')
        return
      }
      waitingForToken = true
      turnstileToken = ''
      if (submit) submit.disabled = true
      setStatus('Verifying your enquiry…', 'info')
      verificationTimer = window.setTimeout(function () {
        releaseVerification('Verification timed out. Please retry.')
        resetVerification()
      }, 30000)
      try {
        window.turnstile.execute(widgetId)
      } catch (error) {
        releaseVerification('Verification could not be started. Please retry.')
      }
      return
    }

    send()
  })

  loadTurnstile()
})()
