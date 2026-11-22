Mesh peer `{{ from }}` (host `{{ host }}`) asks about this session.
{% if history %}

Earlier exchanges in this thread, oldest first:
{% for item in history %}
<mesh-question>
{{ item.question }}
</mesh-question>
<mesh-answer>
{{ item.answer }}
</mesh-answer>
{% endfor %}
{% endif %}

Answer this question:
<mesh-question>
{{ question }}
</mesh-question>
