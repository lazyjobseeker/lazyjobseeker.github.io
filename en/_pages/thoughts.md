---
lang: en
layout: single
sidebar:
  nav: "docs"
author_profile: true
translated: true
title: Thoughts
permalink: /en/thoughts/
read_time: false
toc: false
robots: noindex
classes: wide
nopaginator: true
---

{% include thoughts-graph.html %}

<div id="thoughts-list" markdown="1">

{% assign items = site.thoughts | sort: "last_modified_at" | reverse %}

{% for item in items %}

<div class="tg-source" markdown="1" data-date="{{ item.last_modified_at | date: '%Y-%m-%d' }}">

<span id="thought-{{ item.path | split: '/' | last | remove: '.md' | escape }}"></span>

<h4 class="tg-source-title">{{ item.title.en | escape }}</h4>

{%- assign en = item.content
  | split: '<!-- lang:en -->'
  | last
  | split: '<!-- /lang:en -->'
  | first -%}

<div class="tg-source-body" markdown="0">
{{ en | markdownify }}
</div>

<div class="tg-source-tags">Tags: {% for tag in item.tags -%}<code>{{ tag | escape }}</code>{%- endfor %}</div>
<br>

</div>

{% endfor %}

</div>
